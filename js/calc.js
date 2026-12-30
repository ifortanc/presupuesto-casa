/* Motor de cálculo del presupuesto. Sin dependencias del DOM. */
(function (global) {
  'use strict';

  const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio',
    'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
  const MESES_CORTOS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

  // Frecuencias. "periodo" = meses entre pagos.
  const FRECUENCIAS = {
    M:  { nombre: 'Mensual', periodo: 1 },
    MH: { nombre: 'Mensual variable (con hucha)', periodo: 1 },
    T:  { nombre: 'Trimestral', periodo: 3 },
    C:  { nombre: 'Cuatrimestral', periodo: 4 },
    S:  { nombre: 'Semestral', periodo: 6 },
    A:  { nombre: 'Anual', periodo: 12 },
    V:  { nombre: 'Variable (sin presupuesto)', periodo: 0 }
  };

  const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
  const mod = (a, n) => ((a % n) + n) % n;

  function usaHucha(c) {
    return ['MH', 'T', 'C', 'S', 'A'].includes(c.frecuencia);
  }

  /** ¿Es m (1..12) un mes de pago del concepto? */
  function esMesPago(c, m) {
    if (c.frecuencia === 'M' || c.frecuencia === 'MH') return true;
    if (c.frecuencia === 'V') return false;
    const p = FRECUENCIAS[c.frecuencia].periodo;
    return mod(m - (c.mesPago || 1), p) === 0;
  }

  /** Meses que quedan desde m hasta el próximo pago, ambos incluidos. */
  function mesesHastaPago(c, m) {
    const p = FRECUENCIAS[c.frecuencia].periodo;
    return mod((c.mesPago || 1) - m, p) + 1;
  }

  /** Lo que supone el concepto al mes (lo que se aparta), como la columna Importe del Excel. */
  function importeMensual(c) {
    if (c.frecuencia === 'V') return 0;
    return (Number(c.importe) || 0) / (FRECUENCIAS[c.frecuencia].periodo || 1);
  }

  /** Primer mes del año que se usa (1 = enero). Un año puede empezar a mitad, p. ej. 2026 solo con diciembre. */
  const mesInicio = anio => Math.min(12, Math.max(1, Number(anio.mesInicio) || 1));
  /** Número de meses que se usan en el año. */
  const mesesActivos = anio => 13 - mesInicio(anio);

  /**
   * Tarjetas de crédito: cuenta con tipo 'tarjeta'. Las compras se acumulan en la tarjeta y el día de cargo
   * (por defecto el 1) la cuenta que la paga (pagaDesde) liquida lo comprado hasta el día de corte
   * (por defecto el 27) del mes anterior.
   */
  const esTarjeta = cu => !!cu && cu.tipo === 'tarjeta';
  const datosTarjeta = cu => ({ corte: Math.min(31, Math.max(1, Number(cu.diaCorte) || 27)), cargo: Math.min(28, Math.max(1, Number(cu.diaCargo) || 1)) });
  /** Cuenta a la que se imputa el gasto en el presupuesto: las compras con tarjeta, a la cuenta que la paga. */
  function cuentaPresupuesto(catalogo, id) {
    const cu = catalogo.cuentas.find(c => c.id === id);
    return esTarjeta(cu) && catalogo.cuentas.some(c => c.id === cu.pagaDesde) ? cu.pagaDesde : id;
  }

  /** Hoy en AAAA-MM-DD (Calc.hoy permite fijarlo). */
  const hoyISO = () => global.Calc && global.Calc.hoy ? global.Calc.hoy : new Date().toISOString().slice(0, 10);
  /** Último día del mes m del año a, en AAAA-MM-DD. */
  const finDeMes = (a, m) => a + '-' + String(m).padStart(2, '0') + '-' + String(new Date(a, m, 0).getDate()).padStart(2, '0');

  function entrada(anio, id, m) {
    const v = anio.valores && anio.valores[id];
    return (v && v[m]) || {};
  }

  /**
   * Calcula los 12 meses de un concepto de gasto.
   * Devuelve { meses: [ {mostrado, coste, salida, esPago, manual, pausa, aportacion,
   *                      hucha, faltante, pago} x12 ], huchaFinal }
   *  - mostrado: lo que se ve en la celda (aportación o, en mes de pago, el pago).
   *  - coste: lo que cuenta en el presupuesto del mes (sin doble cómputo).
   *  - salida: lo que sale realmente del banco ese mes.
   */
  function calcularConcepto(c, anio) {
    const meses = [];
    const huchas = anio.huchasIniciales || {};
    let saldo = usaHucha(c) ? (Number(huchas[c.id]) || 0) : 0;
    const previsto = Number(c.importe) || 0;
    const inicio = mesInicio(anio);

    for (let m = 1; m <= 12; m++) {
      if (m < inicio) {
        // Mes anterior al inicio del año: no existe.
        meses.push({ fuera: true, esPago: false, manual: false, pausa: false, pagado: false, aportacion: 0, faltante: 0, pago: 0, mostrado: 0, coste: 0, salida: 0, hucha: saldo, pagadoImporte: 0 });
        continue;
      }
      const e = entrada(anio, c.id, m);
      const manual = e.real !== undefined && e.real !== null && e.real !== '';
      const real = manual ? Number(e.real) : null;
      const pausa = !!e.pausa;
      // Asignado desde el extracto del banco: cada pago conserva su cuenta y su fecha. Un pago del banco
      // siempre es una salida, aunque caiga fuera del mes de pago previsto.
      const banco = manual && !!e.banco;
      const esPago = esMesPago(c, m) || banco;
      // pagado: el importe escrito ya se ha pagado (si no, es solo un dato conocido). Solo cuenta en Tesorería.
      const r = { esPago, manual, pausa, pagado: manual && !!e.pagado, aportacion: 0, faltante: 0, pago: 0, mostrado: 0, coste: 0, salida: 0, hucha: saldo };

      if (pausa) {
        r.hucha = saldo;
        meses.push(r);
        continue;
      }

      if (anio.sinHuchas && usaHucha(c)) {
        // Año sin huchas (p. ej. diciembre de 2026): solo cuentan los pagos que caen en el mes, por su importe completo.
        const v = manual ? real : (esPago ? previsto : 0);
        r.mostrado = r.coste = r.salida = r.pago = v;
      } else if (c.frecuencia === 'M' || c.frecuencia === 'V') {
        const v = manual ? real : (c.frecuencia === 'V' ? 0 : previsto);
        r.mostrado = r.coste = r.salida = r.pago = v;
      } else if (c.frecuencia === 'MH') {
        // Cuota fija cada mes; el pago real se cubre con la hucha.
        r.aportacion = previsto;
        const disponible = saldo + r.aportacion;
        r.pago = manual ? real : previsto;
        r.faltante = Math.max(0, r2(r.pago - disponible));
        saldo = Math.max(0, r2(disponible - r.pago));
        r.mostrado = r.pago;
        r.coste = r.pago; // el total del mes suma lo que se ve en la celda
        r.salida = r.pago;
      } else {
        // Pagos no mensuales con hucha: se reparte lo que falta hasta el próximo pago.
        if (esPago) {
          // En el mes de pago la celda y el total cuentan el pago completo (decisión del usuario: el total del mes = suma de las celdas).
          r.pago = manual ? real : previsto;
          r.cubierto = Math.min(saldo, r.pago);
          r.faltante = r2(Math.max(0, r.pago - saldo));
          saldo = r2(Math.max(0, saldo - r.pago));
          r.mostrado = r.pago;
          r.coste = r.pago;
          r.salida = r.pago;
        } else {
          r.aportacion = manual ? real : r2(Math.max(0, previsto - saldo) / mesesHastaPago(c, m));
          saldo = r2(saldo + r.aportacion);
          r.mostrado = r.coste = r.aportacion;
          r.salida = 0;
        }
      }
      r.hucha = saldo;
      // Lo que ya ha salido del banco: solo los pagos marcados como pagados.
      r.pagadoImporte = r.pagado ? r.salida : 0;
      if (banco) {
        r.banco = true;
        r.pagos = (e.pagos || []).map(p => ({ cuentaId: p.cuentaId, fecha: p.fecha, importe: Number(p.importe) || 0 }));
        // Mientras no acabe el mes, falta lo que queda hasta lo previsto (decisión del usuario).
        const previstoMes = c.frecuencia === 'V' ? 0 : ((anio.sinHuchas && usaHucha(c)) || ['T', 'C', 'S', 'A'].includes(c.frecuencia) ? (esMesPago(c, m) ? previsto : 0) : previsto);
        if (finDeMes(anio.anio, m) >= hoyISO() && previstoMes > real) {
          r.pendiente = r2(previstoMes - real);
          r.mostrado = r2(r.mostrado + r.pendiente);
          r.coste = r2(r.coste + r.pendiente);
        }
      }
      meses.push(r);
    }
    return { meses, huchaFinal: saldo };
  }

  /**
   * Fecha de un extra (AAAA-MM-DD). Los extras antiguos solo tenían mes: se toma el día 1 de ese mes.
   */
  function fechaExtra(x, anio) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(x.fecha || '')) return x.fecha;
    return anio.anio + '-' + String(Number(x.mes) || 1).padStart(2, '0') + '-01';
  }
  const mesExtra = (x, anio) => Number(fechaExtra(x, anio).slice(5, 7));
  /** Extras del año: solo los que tienen fecha entre el 1 de enero y el 31 de diciembre de ese año. */
  function extrasDelAnio(anio) {
    return (anio.extras || []).filter(x => fechaExtra(x, anio).slice(0, 4) === String(anio.anio));
  }

  /** Ingresos de un mes: real si se ha escrito, si no el previsto en los meses de cobro. */
  function calcularIngreso(ing, anio, m) {
    const e = (anio.ingresosValores && anio.ingresosValores[ing.id] && anio.ingresosValores[ing.id][m]) || {};
    const manual = e.real !== undefined && e.real !== null && e.real !== '';
    if (m < mesInicio(anio)) return { valor: 0, manual: false, toca: false, cobrado: false };
    const toca = (ing.meses || []).includes(m);
    // cobrado: ya ha entrado en el banco (asignado desde el extracto o marcado a mano). Solo lo cobrado cuenta en Tesorería.
    return { valor: manual ? Number(e.real) : (toca ? Number(ing.importe) || 0 : 0), manual, toca, cobrado: !!(e.cobrado || e.banco) };
  }

  /**
   * Calcula el año completo.
   * Devuelve totales por cuenta (clave '' = sin cuenta asignada) y totales generales.
   * opciones.simulacion: las salidas son todos los pagos que tocan cada mes (proyección),
   * no solo los marcados como pagados.
   */
  function calcularAnio(catalogo, anio, opciones = {}) {
    const sim = !!opciones.simulacion;
    const cuentas = catalogo.cuentas.map(c => c.id);
    const claves = cuentas.concat(['']);
    const vacio = () => Array(12).fill(0);
    const porCuenta = {};
    claves.forEach(k => {
      porCuenta[k] = {
        ingresosReal: vacio(), ingresoMedio: 0, previsto: 0, gastos: vacio(), salidas: vacio(), traspasos: vacio(),
        reservado: vacio(), saldo: vacio(), saldoLibre: vacio(), diferencia: vacio()
      };
    });
    const conceptos = {};
    const pendientes = [];

    (anio.conceptos || []).forEach(c => {
      const res = calcularConcepto(c, anio);
      conceptos[c.id] = res;
      const kc = cuentas.includes(c.cuentaId) ? c.cuentaId : '';
      const k = kc ? cuentaPresupuesto(catalogo, kc) : '';
      const activos = res.meses.filter(r => !r.pausa && !r.fuera).length;
      if (anio.sinHuchas && usaHucha(c)) {
        // Sin huchas: lo previsto son los pagos que caen en los meses del año.
        const pagos = res.meses.filter(r => r.esPago && !r.pausa && !r.fuera).length;
        porCuenta[k].previsto += (Number(c.importe) || 0) * pagos / mesesActivos(anio);
      } else {
        porCuenta[k].previsto += importeMensual(c) * activos / mesesActivos(anio);
      }
      res.meses.forEach((r, i) => {
        porCuenta[k].gastos[i] += r.coste;
        const pagos = r.pagos || [];
        const enPagos = pagos.reduce((t, p) => t + p.importe, 0);
        const base = sim ? r.salida : (r.pagadoImporte || 0);
        if (base) {
          pagos.forEach(p => { (porCuenta[p.cuentaId] || porCuenta[kc]).salidas[i] += p.importe; });
          porCuenta[kc].salidas[i] += base - enPagos;
        }
        if (sim && r.pendiente) porCuenta[kc].salidas[i] += r.pendiente;
        porCuenta[k].reservado[i] += usaHucha(c) ? r.hucha : 0;
      });
      if (c.pendiente || !kc) pendientes.push(c);
    });

    extrasDelAnio(anio).forEach(x => {
      const kc = cuentas.includes(x.cuentaId) ? x.cuentaId : '';
      const k = kc ? cuentaPresupuesto(catalogo, kc) : '';
      const i = mesExtra(x, anio) - 1;
      porCuenta[k].gastos[i] += Number(x.importe) || 0;
      if (sim || x.pagado) porCuenta[kc].salidas[i] += Number(x.importe) || 0;
    });

    (anio.ingresos || []).forEach(ing => {
      const k = cuentas.includes(ing.cuentaId) ? ing.cuentaId : '';
      let anual = 0;
      for (let m = 1; m <= 12; m++) {
        const ri = calcularIngreso(ing, anio, m), v = ri.valor;
        porCuenta[k].ingresosReal[m - 1] += sim || ri.cobrado ? v : 0;
        anual += (m >= mesInicio(anio) && (ing.meses || []).includes(m)) ? Number(ing.importe) || 0 : 0;
      }
      porCuenta[k].ingresoMedio += anual / mesesActivos(anio);
    });

    // Traspasos entre cuentas: restan en la de origen y suman en la de destino (Tesorería y Simulación).
    traspasosDelAnio(anio).forEach(tr => {
      if (!sim && !traspasoHecho(tr)) return; // en Tesorería, solo los traspasos ya hechos
      const i = Number(tr.fecha.slice(5, 7)) - 1;
      const imp = Number(tr.importe) || 0;
      if (porCuenta[tr.origen]) porCuenta[tr.origen].traspasos[i] -= imp;
      if (porCuenta[tr.destino]) porCuenta[tr.destino].traspasos[i] += imp;
    });
    // Cargos de las tarjetas en la cuenta que las paga.
    catalogo.cuentas.filter(esTarjeta).forEach(cu => {
      cargosTarjeta(catalogo, anio, cu.id, sim).forEach(l => {
        if (!sim && !l.realizado) return; // en Tesorería, solo los cargos que ya ha hecho el banco
        if (porCuenta[l.origen]) porCuenta[l.origen].traspasos[l.mes - 1] -= l.importe;
        porCuenta[l.destino].traspasos[l.mes - 1] += l.importe;
      });
    });

    const saldosIni = anio.saldosIniciales || {};
    claves.forEach(k => {
      const t = porCuenta[k];
      let saldo = Number(saldosIni[k]) || 0;
      for (let i = 0; i < 12; i++) {
        t.gastos[i] = r2(t.gastos[i]);
        t.salidas[i] = r2(t.salidas[i]);
        t.reservado[i] = r2(t.reservado[i]);
        t.diferencia[i] = i + 1 < mesInicio(anio) ? 0 : r2(t.ingresoMedio - t.gastos[i]);
        t.traspasos[i] = r2(t.traspasos[i]);
        saldo = r2(saldo + t.ingresosReal[i] - t.salidas[i] + t.traspasos[i]);
        t.saldo[i] = saldo;
        // Tesorería: saldo inicial + ingresos − pagos ya realizados.
        t.saldoLibre[i] = saldo;
      }
      t.ingresoMedio = r2(t.ingresoMedio);
      t.previsto = r2(t.previsto);
    });

    const total = { ingresosReal: vacio(), ingresoMedio: 0, previsto: 0, gastos: vacio(), salidas: vacio(), reservado: vacio(), saldo: vacio(), saldoLibre: vacio(), diferencia: vacio() };
    claves.forEach(k => {
      const t = porCuenta[k];
      total.ingresoMedio += t.ingresoMedio;
      total.previsto += t.previsto;
      ['ingresosReal', 'gastos', 'salidas', 'reservado', 'saldo', 'saldoLibre'].forEach(f => {
        for (let i = 0; i < 12; i++) total[f][i] += t[f][i];
      });
    });
    total.ingresoMedio = r2(total.ingresoMedio);
    total.previsto = r2(total.previsto);
    for (let i = 0; i < 12; i++) {
      ['ingresosReal', 'gastos', 'salidas', 'reservado', 'saldo', 'saldoLibre'].forEach(f => { total[f][i] = r2(total[f][i]); });
      total.diferencia[i] = i + 1 < mesInicio(anio) ? 0 : r2(total.ingresoMedio - total.gastos[i]);
    }

    return { porCuenta, total, conceptos, pendientes };
  }

  /** ¿Se ha hecho ya el traspaso? (marcado a mano o enlazado con un movimiento del banco). */
  const traspasoHecho = t => !!(t.realizado || t.banco);

  /** Traspasos del año (con fecha dentro del año). */
  function traspasosDelAnio(anio) {
    return (anio.transferencias || []).filter(t => /^\d{4}-\d{2}-\d{2}$/.test(t.fecha || '') && t.fecha.slice(0, 4) === String(anio.anio));
  }

  /** Fecha AAAA-MM-DD del día d del mes m (si el mes es más corto, el último día). */
  /** Fecha puesta a mano para un mes concreto (en Tesorería), si la hay. */
  function fechaMes(mapa, id, m) {
    const e = ((mapa || {})[id] || {})[m];
    return e && /^\d{4}-\d{2}-\d{2}$/.test(e.fecha || '') ? e.fecha : null;
  }

  function fechaDia(a, m, d) {
    const ultimo = new Date(a, m, 0).getDate();
    const dia = Math.min(Math.max(Number(d) || 1, 1), ultimo);
    return a + '-' + String(m).padStart(2, '0') + '-' + String(dia).padStart(2, '0');
  }

  /**
   * Movimientos con fecha de una cuenta: ingresos (día de cobro), pagos de conceptos (día de cargo),
   * extras (fecha de pago) y traspasos. importe > 0 entra, < 0 sale. pagado = ya es un dato real.
   */
  function movimientosCuenta(catalogo, anio, cuentaId, opciones = {}) {
    const mov = movimientosBase(catalogo, anio, cuentaId);
    catalogo.cuentas.filter(esTarjeta).forEach(cu => {
      if (cu.id !== cuentaId && cu.pagaDesde !== cuentaId) return;
      cargosTarjeta(catalogo, anio, cu.id, !!opciones.simulacion).forEach(l => {
        const nombre = 'Cargo ' + cu.nombre;
        const datos = { pagado: l.realizado, banco: l.realizado, nombre, partida: 'Cargo de tarjeta', cargoTarjeta: cu.id, ref: { tipo: 'cargo', id: cu.id, mes: l.mes } };
        if (l.destino === cuentaId) mov.push(Object.assign({ fecha: l.fecha, importe: l.importe }, datos));
        if (l.origen === cuentaId) mov.push(Object.assign({ fecha: l.fecha, importe: -l.importe }, datos));
      });
    });
    return mov.sort((x, y) => x.fecha.localeCompare(y.fecha));
  }

  /**
   * Cargos de una tarjeta en el año: [{ mes, fecha, importe, origen, destino }].
   * El primer mes del año se carga lo indicado en cargosIniciales (lo que se debía a la fecha de corte
   * anterior); si no se indica, toda la deuda inicial. Los demás meses, la deuda a la fecha de corte
   * del mes anterior. simulacion: cuenta todas las compras previstas, no solo las pagadas.
   */
  function cargosTarjeta(catalogo, anio, cuentaId, simulacion) {
    const cu = catalogo.cuentas.find(c => c.id === cuentaId);
    if (!esTarjeta(cu)) return [];
    const a = anio.anio, ini = mesInicio(anio), { corte, cargo } = datosTarjeta(cu);
    const mov = movimientosBase(catalogo, anio, cuentaId).filter(mv => simulacion || mv.pagado);
    const saldoIni = Number((anio.saldosIniciales || {})[cuentaId]) || 0;
    const ci = (anio.cargosIniciales || {})[cuentaId];
    const fijos = (anio.cargosTarjeta || {})[cuentaId] || {};
    const res = [];
    let cargado = 0;
    for (let m = ini; m <= 12; m++) {
      let imp;
      if (fijos[m] !== undefined && fijos[m] !== null && fijos[m] !== '') imp = Number(fijos[m]);
      else if (m === ini) imp = ci !== undefined && ci !== null && ci !== '' ? Number(ci) : -saldoIni;
      else {
        const hasta = fechaDia(a, m - 1, corte);
        let deuda = saldoIni + cargado;
        mov.forEach(mv => { if (mv.fecha <= hasta) deuda += mv.importe; });
        imp = -deuda;
      }
      imp = r2(Math.max(0, imp));
      cargado += imp;
      // realizado: el importe del cargo viene del extracto del banco.
      if (imp) res.push({ mes: m, fecha: fechaDia(a, m, cargo), importe: imp, origen: cu.pagaDesde, destino: cuentaId, realizado: fijos[m] !== undefined && fijos[m] !== null && fijos[m] !== '' });
    }
    return res;
  }

  /** Lo que una tarjeta debe a 31 de diciembre y lo que de eso se cargará el primer día de cargo del año siguiente. */
  function deudaTarjetaFinAnio(catalogo, anio, cuentaId, simulacion) {
    const cu = catalogo.cuentas.find(c => c.id === cuentaId);
    const { corte } = datosTarjeta(cu);
    const mov = movimientosCuenta(catalogo, anio, cuentaId, { simulacion }).filter(mv => simulacion || mv.pagado);
    const saldoIni = Number((anio.saldosIniciales || {})[cuentaId]) || 0;
    const saldo = hasta => r2(mov.reduce((s, mv) => mv.fecha <= hasta ? s + mv.importe : s, saldoIni));
    return { saldo: saldo(anio.anio + '-12-31'), cargo: r2(Math.max(0, -saldo(fechaDia(anio.anio, 12, corte)))) };
  }

  /** Movimientos de la cuenta sin los cargos de tarjeta. */
  function movimientosBase(catalogo, anio, cuentaId) {
    const a = anio.anio, mov = [];
    (anio.conceptos || []).forEach(c => {
      calcularConcepto(c, anio).meses.forEach((r, i) => {
        const pagos = r.pagos || [];
        const ref = { tipo: 'concepto', id: c.id, mes: i + 1 }, partida = c.partida || '';
        pagos.forEach(p => { if (p.cuentaId === cuentaId) mov.push({ fecha: p.fecha, importe: -p.importe, pagado: true, banco: true, nombre: c.nombre, partida, ref }); });
        if (c.cuentaId !== cuentaId) return;
        const resto = r2(r.salida - pagos.reduce((t, p) => t + p.importe, 0));
        const fPrev = fechaMes(anio.valores, c.id, i + 1) || fechaDia(a, i + 1, c.dia);
        if (resto) mov.push({ fecha: fPrev, importe: -resto, pagado: r.pagado, nombre: c.nombre, partida, ref });
        if (r.pendiente) {
          const ultima = pagos.reduce((f, p) => p.fecha > f ? p.fecha : f, fPrev);
          mov.push({ fecha: ultima, importe: -r.pendiente, pagado: false, nombre: c.nombre + ' (falta)', partida, ref });
        }
      });
    });
    extrasDelAnio(anio).filter(x => x.cuentaId === cuentaId).forEach(x => {
      mov.push({ fecha: fechaExtra(x, anio), importe: -(Number(x.importe) || 0), pagado: !!x.pagado, banco: !!x.banco, nombre: x.nombre, partida: x.partida || 'Extras', ref: { tipo: 'extra', id: x.id } });
    });
    (anio.ingresos || []).filter(g => g.cuentaId === cuentaId).forEach(g => {
      for (let m = 1; m <= 12; m++) {
        const ri = calcularIngreso(g, anio, m);
        if (!ri.valor) continue;
        // Si se ha cobrado según el extracto, con la fecha real del banco.
        const e = ((anio.ingresosValores || {})[g.id] || {})[m] || {};
        const fb = (e.movs || []).map(id => ((anio.movimientosBanco || []).find(x => x.id === id) || {}).fecha).filter(Boolean).sort()[0];
        mov.push({ fecha: fb || fechaMes(anio.ingresosValores, g.id, m) || fechaDia(a, m, g.dia), importe: ri.valor, pagado: ri.cobrado, banco: !!fb, nombre: g.nombre, partida: 'Ingresos', ref: { tipo: 'ingreso', id: g.id, mes: m } });
      }
    });
    traspasosDelAnio(anio).forEach(t => {
      const datos = { pagado: traspasoHecho(t), banco: !!t.banco, nombre: 'Traspaso', nota: t.nota || '', partida: 'Traspaso', traspaso: t.id, ref: { tipo: 'traspaso', id: t.id }, origen: t.origen, destino: t.destino };
      if (t.origen === cuentaId) mov.push(Object.assign({ fecha: t.fecha, importe: -(Number(t.importe) || 0) }, datos));
      if (t.destino === cuentaId) mov.push(Object.assign({ fecha: t.fecha, importe: Number(t.importe) || 0 }, datos));
    });
    return mov;
  }

  /**
   * Saldo de una cuenta al final del día indicado.
   * real: solo con lo ya pagado; estimado: con todos los pagos previstos hasta esa fecha.
   * pendientes: pagos previstos hasta esa fecha que aún no están marcados como pagados.
   */
  function saldoEnFecha(catalogo, anio, cuentaId, fecha, opciones = {}) {
    const ini = Number((anio.saldosIniciales || {})[cuentaId]) || 0;
    let real = ini, estimado = ini;
    const pendientes = [];
    const vale = mv => mv.fecha <= fecha && !(opciones.sinTraspaso && mv.traspaso === opciones.sinTraspaso);
    movimientosCuenta(catalogo, anio, cuentaId).forEach(mv => { if (vale(mv) && mv.pagado) real += mv.importe; });
    movimientosCuenta(catalogo, anio, cuentaId, { simulacion: true }).forEach(mv => {
      if (!vale(mv)) return;
      estimado += mv.importe;
      if (!mv.pagado) pendientes.push(mv);
    });
    return { real: r2(real), estimado: r2(estimado), pendientes };
  }

  /**
   * Prepara el año anterior, que empieza en el mes indicado (p. ej. 2026 desde diciembre),
   * con los conceptos e ingresos del año dado. Sin huchas: solo cuentan los pagos del mes.
   */
  function crearAnioAnterior(anio, inicio) {
    const copia = JSON.parse(JSON.stringify(anio));
    return {
      anio: anio.anio - 1,
      mesInicio: inicio,
      sinHuchas: true,
      saldosIniciales: {},
      huchasIniciales: {},
      conceptos: copia.conceptos,
      ingresos: copia.ingresos,
      valores: {},
      ingresosValores: {},
      extras: [],
      transferencias: []
    };
  }

  /**
   * Lo que un año deja al siguiente a 31 de diciembre: saldo de cada cuenta, lo que cada tarjeta cargará
   * el primer día de cargo y el dinero de cada hucha. simulacion: con todos los pagos previstos
   * (estimado); si no, solo con los pagados (como en Tesorería). Un año sin huchas no deja huchas.
   */
  function arrastre(catalogo, anio, simulacion) {
    const fecha = anio.anio + '-12-31';
    const saldos = {}, cargos = {}, huchas = {};
    catalogo.cuentas.forEach(cu => {
      const s = saldoEnFecha(catalogo, anio, cu.id, fecha);
      saldos[cu.id] = simulacion ? s.estimado : s.real;
      if (esTarjeta(cu)) cargos[cu.id] = deudaTarjetaFinAnio(catalogo, anio, cu.id, simulacion).cargo;
    });
    if (!anio.sinHuchas) (anio.conceptos || []).forEach(c => { if (usaHucha(c)) huchas[c.id] = calcularConcepto(c, anio).huchaFinal; });
    return { saldos, cargos, huchas };
  }

  /**
   * Diferencias entre lo que el año anterior deja a 31 de diciembre y lo que el año siguiente tiene como punto de partida.
   * Devuelve [{ clave, tipo: 'saldo'|'cargo'|'hucha', id, ahora, debe }].
   */
  function diferenciasArrastre(catalogo, anterior, anio, simulacion) {
    const ar = arrastre(catalogo, anterior, simulacion), d = [];
    const num = v => Number(v) || 0;
    const mira = (tipo, id, ahora, debe) => { if (Math.abs(num(ahora) - num(debe)) >= 0.005) d.push({ clave: tipo + ':' + id, tipo, id, ahora: r2(num(ahora)), debe: r2(num(debe)) }); };
    catalogo.cuentas.forEach(cu => {
      mira('saldo', cu.id, (anio.saldosIniciales || {})[cu.id], ar.saldos[cu.id]);
      if (esTarjeta(cu)) {
        const ci = (anio.cargosIniciales || {})[cu.id];
        // Sin cargo inicial escrito se carga toda la deuda inicial.
        mira('cargo', cu.id, ci !== undefined && ci !== null && ci !== '' ? ci : Math.max(0, -num((anio.saldosIniciales || {})[cu.id])), ar.cargos[cu.id]);
      }
    });
    if (!anterior.sinHuchas && !anio.sinHuchas) {
      (anio.conceptos || []).forEach(c => { if (usaHucha(c) && c.id in ar.huchas) mira('hucha', c.id, (anio.huchasIniciales || {})[c.id], ar.huchas[c.id]); });
    }
    return d;
  }

  /**
   * Pagos de un año (gastos de los conceptos y extras) que a 31 de diciembre siguen sin marcar como pagados
   * y se pueden traer al año siguiente. Cada uno: { clave, tipo, id, mes, nombre, partida, cuentaId, importe, real, dia }.
   * Los ya traídos a `destino` (extras con deAnterior de este año) no se ofrecen otra vez.
   */
  function pendientesArrastre(catalogo, anio, destino) {
    const fin = anio.anio + '-12-31', res = {};
    const traidos = new Set(((destino && destino.extras) || []).filter(x => x.deAnterior && x.deAnterior.anio === anio.anio).map(x => x.deAnterior.clave));
    catalogo.cuentas.forEach(cu => {
      movimientosCuenta(catalogo, anio, cu.id, { simulacion: true }).forEach(mv => {
        if (mv.pagado || mv.importe >= 0 || mv.fecha > fin || mv.cargoTarjeta || !mv.ref) return;
        let clave, nombre, real, mes = 0, dia = 1;
        if (mv.ref.tipo === 'concepto') {
          const c = (anio.conceptos || []).find(k => k.id === mv.ref.id);
          if (!c) return;
          mes = mv.ref.mes; dia = Number(c.dia) || 1; nombre = c.nombre;
          const e = entrada(anio, c.id, mes);
          real = e.real !== undefined && e.real !== null && e.real !== '';
          clave = 'concepto:' + c.id + ':' + mes;
        } else if (mv.ref.tipo === 'extra') {
          const x = (anio.extras || []).find(k => k.id === mv.ref.id);
          if (!x) return;
          nombre = x.nombre; real = !!x.real; mes = mesExtra(x, anio); dia = Number(fechaExtra(x, anio).slice(8, 10)) || 1;
          clave = 'extra:' + x.id;
        } else return;
        if (traidos.has(clave)) return;
        if (res[clave]) res[clave].importe = r2(res[clave].importe - mv.importe);
        else res[clave] = { clave, tipo: mv.ref.tipo, id: mv.ref.id, mes, nombre, partida: mv.partida, cuentaId: cu.id, importe: r2(-mv.importe), real, dia };
      });
    });
    return Object.values(res).filter(p => p.importe > 0).sort((a, b) => a.mes - b.mes || a.nombre.localeCompare(b.nombre));
  }

  /**
   * Extra del año siguiente que trae un pago pendiente del año anterior, en el mes elegido
   * (con el día de cargo del concepto, o el último del mes si no existe).
   */
  function extraDePendiente(p, anioOrigen, anioDestino, mes, id) {
    const m = Math.min(12, Math.max(mesInicio(anioDestino), Number(mes) || 1));
    return { id, nombre: `${p.nombre} (pendiente de ${anioOrigen.anio})`, fecha: fechaDia(anioDestino.anio, m, p.dia), mes: m, importe: p.importe,
      partida: p.partida, cuentaId: p.cuentaId, real: !!p.real, pagado: false, deAnterior: { anio: anioOrigen.anio, clave: p.clave } };
  }

  /** Prepara el año siguiente a partir de uno ya calculado (saldos con lo pagado). */
  function crearAnioSiguiente(catalogo, anio) {
    const copia = JSON.parse(JSON.stringify(anio));
    const ar = arrastre(catalogo, anio, false);
    return {
      anio: anio.anio + 1,
      saldosIniciales: ar.saldos,
      cargosIniciales: ar.cargos,
      huchasIniciales: ar.huchas,
      arrastre: { modo: 'real' },
      conceptos: copia.conceptos,
      ingresos: copia.ingresos,
      valores: {},
      ingresosValores: {},
      extras: [],
      transferencias: []
    };
  }

  /**
   * Todos los movimientos del año en orden de fecha, de todas las cuentas, con el saldo de su cuenta
   * después de cada uno. simulacion: también lo previsto; si no (Tesorería), solo lo ya ocurrido (o también lo previsto con conPrevistos).
   * El mismo día van primero las entradas. Cada fila: { fecha, importe, nombre, partida, cuentaId, saldo, pagado, banco, ref }.
   */
  function diario(catalogo, anio, opciones = {}) {
    // conPrevistos (Tesorería): también lo previsto, con dos saldos: saldoReal (solo lo ocurrido) y saldoEstimado (todo).
    const sim = !!opciones.simulacion, todo = sim || !!opciones.conPrevistos, filas = [];
    catalogo.cuentas.forEach(cu => {
      const ini = Number((anio.saldosIniciales || {})[cu.id]) || 0;
      let real = ini, est = ini;
      movimientosCuenta(catalogo, anio, cu.id, { simulacion: todo })
        .filter(mv => todo || mv.pagado)
        .sort((x, y) => x.fecha.localeCompare(y.fecha) || (y.importe > 0) - (x.importe > 0))
        .forEach((mv, n) => {
          est = r2(est + mv.importe);
          if (mv.pagado) real = r2(real + mv.importe);
          filas.push(Object.assign({ cuentaId: cu.id, saldo: sim ? est : real, saldoReal: real, saldoEstimado: est, n }, mv));
        });
    });
    const orden = Object.fromEntries(catalogo.cuentas.map((c, i) => [c.id, i]));
    return filas.sort((x, y) => x.fecha.localeCompare(y.fecha) || (y.importe > 0) - (x.importe > 0) || orden[x.cuentaId] - orden[y.cuentaId] || x.n - y.n);
  }

  /**
   * Huchas en el diario: lo que se aparta cada mes (importe > 0) y lo que se usa en el mes del pago (importe < 0).
   * No son movimientos del banco: el dinero sigue en la cuenta, pero tiene que estar ahí hasta el pago.
   * Cada fila: { fecha, importe, nombre, partida, cuentaId (la que paga), hucha: true, ref: { tipo: 'hucha', id, mes } }.
   * iniciales: lo que ya había apartado al empezar el año, por cuenta.
   */
  function movimientosHucha(catalogo, anio) {
    const a = anio.anio, filas = [], iniciales = {};
    if (anio.sinHuchas) return { filas, iniciales };
    const ids = catalogo.cuentas.map(c => c.id);
    (anio.conceptos || []).filter(usaHucha).forEach(c => {
      const cuentaId = ids.includes(c.cuentaId) ? cuentaPresupuesto(catalogo, c.cuentaId) : '';
      let antes = Number((anio.huchasIniciales || {})[c.id]) || 0;
      iniciales[cuentaId] = r2((iniciales[cuentaId] || 0) + antes);
      calcularConcepto(c, anio).meses.forEach((r, i) => {
        if (r.fuera) return;
        const delta = r2(r.hucha - antes);
        antes = r.hucha;
        if (!delta) return;
        const m = i + 1;
        const banco = (r.pagos || []).map(p => p.fecha).sort()[0];
        const fecha = (delta < 0 && banco) || fechaMes(anio.valores, c.id, m) || fechaDia(a, m, c.dia);
        // vence: fecha del pago para el que se aparta (el próximo mes de pago, aunque sea del año siguiente).
        let vence = fecha;
        if (delta > 0) for (let k = m; k < m + 13; k++) {
          const mm = (k - 1) % 12 + 1, aa = a + Math.floor((k - 1) / 12);
          if (esMesPago(c, mm)) { vence = (aa === a && fechaMes(anio.valores, c.id, mm)) || fechaDia(aa, mm, c.dia); break; }
        }
        filas.push({ fecha, vence, importe: delta, nombre: (delta > 0 ? 'Apartar para ' : 'Se usa la hucha de ') + c.nombre, partida: c.partida || '',
          cuentaId, hucha: true, pagado: false, ref: { tipo: 'hucha', id: c.id, mes: m } });
      });
    });
    return { filas: filas.sort((x, y) => x.fecha.localeCompare(y.fecha)), iniciales };
  }

  // ---------- Capa de simulación ----------
  // Lo que se cambia en la vista Simulación no toca los datos reales (Presupuesto/Tesorería): se guarda
  // aparte, en anio.simulacion, como diferencias sobre los datos reales.
  //   celdas: valores / ingresosValores → { id: { mes: valor | null } }   (null = celda vacía en la simulación)
  //   listas: conceptos / ingresos / extras / transferencias → { id: objeto | null }   (null = quitado)
  //   mapas: huchasIniciales / saldosIniciales → { id: valor | null }
  const SIM_CELDAS = ['valores', 'ingresosValores'];
  const SIM_LISTAS = ['conceptos', 'ingresos', 'extras', 'transferencias'];
  const SIM_MAPAS = ['huchasIniciales', 'saldosIniciales'];
  const copiar = o => o === undefined ? undefined : JSON.parse(JSON.stringify(o));
  const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  /** Copia del año con los cambios de la simulación aplicados (sin el campo simulacion). */
  function aplicarSimulacion(anio) {
    const sim = anio.simulacion || {};
    const c = copiar(anio);
    delete c.simulacion;
    SIM_CELDAS.forEach(k => {
      c[k] = c[k] || {};
      Object.entries(sim[k] || {}).forEach(([id, meses]) => {
        const v = c[k][id] = c[k][id] || {};
        Object.entries(meses).forEach(([m, val]) => { if (val === null) delete v[m]; else v[m] = copiar(val); });
        if (!Object.keys(v).length) delete c[k][id];
      });
    });
    SIM_LISTAS.forEach(k => {
      const cambios = sim[k] || {};
      const lista = (c[k] || []).filter(x => cambios[x.id] !== null).map(x => cambios[x.id] ? copiar(cambios[x.id]) : x);
      Object.entries(cambios).forEach(([id, o]) => { if (o && !lista.some(x => x.id === id)) lista.push(copiar(o)); });
      c[k] = lista;
    });
    SIM_MAPAS.forEach(k => {
      c[k] = c[k] || {};
      Object.entries(sim[k] || {}).forEach(([id, val]) => { if (val === null) delete c[k][id]; else c[k][id] = val; });
    });
    return c;
  }

  /** Diferencias entre una copia simulada y el año real: lo que se guarda en anio.simulacion. */
  function diferenciasSimulacion(simulado, real) {
    const d = {};
    SIM_CELDAS.forEach(k => {
      const a = simulado[k] || {}, b = real[k] || {}, out = {};
      new Set([...Object.keys(a), ...Object.keys(b)]).forEach(id => {
        const ma = a[id] || {}, mb = b[id] || {};
        new Set([...Object.keys(ma), ...Object.keys(mb)]).forEach(m => {
          if (!igual(ma[m], mb[m])) (out[id] = out[id] || {})[m] = ma[m] === undefined ? null : copiar(ma[m]);
        });
      });
      if (Object.keys(out).length) d[k] = out;
    });
    SIM_LISTAS.forEach(k => {
      const a = simulado[k] || [], b = real[k] || [], out = {};
      a.forEach(x => { const y = b.find(z => z.id === x.id); if (!y || !igual(x, y)) out[x.id] = copiar(x); });
      b.forEach(y => { if (!a.some(x => x.id === y.id)) out[y.id] = null; });
      if (Object.keys(out).length) d[k] = out;
    });
    SIM_MAPAS.forEach(k => {
      const a = simulado[k] || {}, b = real[k] || {}, out = {};
      new Set([...Object.keys(a), ...Object.keys(b)]).forEach(id => {
        if (!igual(a[id], b[id])) out[id] = a[id] === undefined ? null : a[id];
      });
      if (Object.keys(out).length) d[k] = out;
    });
    return d;
  }

  /** ¿Cambia la simulación este dato? tipo: 'valores' | 'ingresosValores' (con mes) o una lista/mapa (sin mes). */
  function simulado(anio, tipo, id, m) {
    const s = ((anio.simulacion || {})[tipo] || {})[id];
    if (s === undefined) return false;
    return m === undefined ? true : s[m] !== undefined;
  }

  /** Quita de la simulación un dato (vuelve al dato real). Sin tipo, quita toda la simulación. */
  function quitarSimulacion(anio, tipo, id, m) {
    if (!tipo) { delete anio.simulacion; return; }
    const s = (anio.simulacion || {})[tipo];
    if (!s || s[id] === undefined) return;
    if (m === undefined) delete s[id];
    else { delete s[id][m]; if (!Object.keys(s[id]).length) delete s[id]; }
    if (!Object.keys(s).length) delete anio.simulacion[tipo];
    if (!Object.keys(anio.simulacion).length) delete anio.simulacion;
  }

  /** Número de datos que cambia la simulación. */
  function cambiosSimulacion(anio) {
    const s = anio.simulacion || {};
    let n = 0;
    SIM_CELDAS.forEach(k => Object.values(s[k] || {}).forEach(ms => { n += Object.keys(ms).length; }));
    SIM_LISTAS.concat(SIM_MAPAS).forEach(k => { n += Object.keys(s[k] || {}).length; });
    return n;
  }

  global.Calc = {
    MESES, MESES_CORTOS, FRECUENCIAS, r2, usaHucha, importeMensual, esMesPago, mesesHastaPago,
    calcularConcepto, calcularIngreso, calcularAnio, crearAnioSiguiente, fechaExtra, mesExtra, extrasDelAnio,
    traspasosDelAnio, movimientosCuenta, diario, movimientosHucha, fechaDia, fechaMes, saldoEnFecha, mesInicio, crearAnioAnterior,
    finDeMes, traspasoHecho, esTarjeta, cuentaPresupuesto, cargosTarjeta, deudaTarjetaFinAnio, arrastre, diferenciasArrastre, pendientesArrastre, extraDePendiente,
    aplicarSimulacion, diferenciasSimulacion, CAMPOS_SIM: SIM_CELDAS.concat(SIM_LISTAS, SIM_MAPAS, ["simulacion"]), simulado, quitarSimulacion, cambiosSimulacion
  };
})(typeof window !== 'undefined' ? window : globalThis);
