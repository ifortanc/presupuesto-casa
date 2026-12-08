/*
 * Importación de extractos del banco. Sin DOM y sin servicios externos: todo con reglas fijas.
 *  - leer(nombreArchivo, arrayBuffer): lee un .xls (Caixa, tarjeta Caixa) o .csv (Laboral) y devuelve sus movimientos.
 *  - importar(anio, cuentaId, movimientos): los añade al año sin repetir los ya importados.
 *  - proponer(catalogo, anio, mov): a qué corresponde un movimiento (reglas guardadas y coincidencias de importe y fecha).
 *  - asignar / desasignar: aplican la decisión (gasto pagado, extra, ingreso, traspaso, cargo de tarjeta o ignorar).
 * Los movimientos se guardan en anio.movimientosBanco; las reglas, en catalogo.reglasBanco.
 */
(function (global) {
  'use strict';
  const C = () => global.Calc;
  const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;

  // ---------- Lectura de archivos ----------
  const sinAcentos = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '');
  const cab = s => sinAcentos(s).toLowerCase().replace(/\s+/g, ' ').trim();

  /** "1.234,56" / "-8" / 12.5 → número. */
  function numero(v) {
    if (typeof v === 'number') return v;
    let t = String(v || '').replace(/[€\s]/g, '');
    if (!t) return NaN;
    if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
    return Number(t);
  }

  /** Número de serie de Excel o "dd/mm/aaaa[ hh:mm]" → AAAA-MM-DD. */
  function fecha(v) {
    if (typeof v === 'number') return global.Xls.fecha(v);
    const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/.exec(String(v || '').trim());
    if (!m) return null;
    const a = m[3].length === 2 ? '20' + m[3] : m[3];
    return a + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
  }

  function csv(texto) {
    texto = texto.replace(/^﻿/, '');
    const lineas = texto.split(/\r?\n/).filter(l => l.trim());
    const sep = [';', '\t', ','].sort((a, b) => lineas[0].split(b).length - lineas[0].split(a).length)[0];
    return lineas.map(l => {
      const out = []; let cur = '', comillas = false;
      for (let i = 0; i < l.length; i++) {
        const ch = l[i];
        if (ch === '"') { if (comillas && l[i + 1] === '"') { cur += '"'; i++; } else comillas = !comillas; }
        else if (ch === sep && !comillas) { out.push(cur); cur = ''; }
        else cur += ch;
      }
      out.push(cur);
      return out.map(x => x.trim());
    });
  }

  /**
   * Lee un extracto. Reconoce las columnas por su cabecera (Fecha, Importe, Concepto/Movimiento/Establecimiento,
   * Más datos, Saldo). En los extractos de tarjeta las compras vienen en positivo: se pasan a negativo.
   * Devuelve { formato: { firma, tarjeta }, movimientos: [{ fecha, importe, texto, detalle, saldo }] }.
   */
  function leer(nombre, buf) {
    const u8 = new Uint8Array(buf);
    let filas;
    if (u8[0] === 0xD0 && u8[1] === 0xCF) filas = global.Xls.leer(buf);
    else if (u8[0] === 0x50 && u8[1] === 0x4B) throw new Error('Los .xlsx aún no se pueden leer. Descarga el extracto en .xls o .csv.');
    else {
      let t = new TextDecoder('utf-8').decode(u8);
      if (t.includes('�')) t = new TextDecoder('windows-1252').decode(u8);
      filas = csv(t);
    }
    const h = filas.findIndex(f => f && f.some(x => cab(x) === 'fecha') && f.some(x => cab(x) === 'importe'));
    if (h < 0) throw new Error('No encuentro las columnas Fecha e Importe en el archivo.');
    const cabs = filas[h].map(cab);
    const col = (...nombres) => cabs.findIndex(x => nombres.includes(x));
    const iF = col('fecha'), iI = col('importe');
    const iT = col('movimiento', 'concepto', 'establecimiento/concepto', 'establecimiento', 'descripcion');
    const iD = col('mas datos', 'observaciones');
    const iS = col('saldo', 'saldo posterior');
    const tarjeta = cabs.some(x => x.startsWith('establecimiento'));
    const movimientos = [];
    for (const f of filas.slice(h + 1)) {
      if (!f) continue;
      const fe = fecha(f[iF]), imp = numero(f[iI]);
      if (!fe || Number.isNaN(imp)) continue;
      movimientos.push({
        fecha: fe,
        importe: r2(tarjeta ? -imp : imp),
        texto: iT >= 0 ? String(f[iT] ?? '').trim() : '',
        detalle: iD >= 0 ? String(f[iD] ?? '').trim() : '',
        saldo: iS >= 0 && !Number.isNaN(numero(f[iS])) ? r2(numero(f[iS])) : null
      });
    }
    return { formato: { firma: cabs.filter(Boolean).join('|'), tarjeta }, movimientos };
  }

  // ---------- Importar sin repetir ----------
  const claveMov = (cuentaId, m) => [cuentaId, m.fecha, m.importe.toFixed(2), m.texto, m.detalle].join('|');

  /**
   * Añade al año los movimientos de una cuenta. Dos movimientos iguales (misma fecha, importe y texto) en un mismo
   * extracto son dos movimientos; al volver a importar, solo se añaden los que sobran respecto a lo ya importado.
   */
  function importar(anio, cuentaId, movs) {
    anio.movimientosBanco = anio.movimientosBanco || [];
    const desde = anio.anio + '-' + String(C().mesInicio(anio)).padStart(2, '0') + '-01', hasta = anio.anio + '-12-31';
    const ya = {};
    anio.movimientosBanco.forEach(m => { const k = claveMov(m.cuentaId, m); ya[k] = (ya[k] || 0) + 1; });
    const vistos = {};
    let nuevos = 0, repetidos = 0, fuera = 0;
    movs.forEach(m => {
      if (m.fecha < desde || m.fecha > hasta) { fuera++; return; }
      const k = claveMov(cuentaId, m);
      vistos[k] = (vistos[k] || 0) + 1;
      if (vistos[k] <= (ya[k] || 0)) { repetidos++; return; }
      anio.movimientosBanco.push({ id: 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), cuentaId, fecha: m.fecha, importe: m.importe, texto: m.texto, detalle: m.detalle, saldo: m.saldo, asignado: null });
      nuevos++;
    });
    anio.movimientosBanco.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.cuentaId.localeCompare(b.cuentaId));
    return { nuevos, repetidos, fuera };
  }

  // ---------- Reglas ----------
  /** Texto de una regla: sin acentos, en minúsculas y sin números (referencias y fechas que cambian cada vez). */
  const patron = m => sinAcentos(m.texto + ' ' + (m.detalle || '')).toLowerCase().replace(/\d+/g, ' ').replace(/[^a-z0-9ñ.&/ ]/g, ' ').replace(/\s+/g, ' ').trim();
  const textoDe = m => sinAcentos(m.texto + ' ' + (m.detalle || '')).toLowerCase().replace(/\s+/g, ' ');

  /** Regla que encaja con el movimiento. Con sinImporte, las reglas de reparto valen aunque el importe haya cambiado. */
  function reglaPara(catalogo, mov, sinImporte) {
    const t = textoDe(mov).replace(/\d+/g, ' ').replace(/[^a-z0-9ñ.&/ ]/g, ' ').replace(/\s+/g, ' ');
    const reglas = (catalogo.reglasBanco || []).filter(r => (!r.cuentaId || r.cuentaId === mov.cuentaId) && r.patron && t.includes(r.patron));
    if (sinImporte) return reglas.filter(r => r.destino && r.destino.tipo === 'reparto').pop(); // la más reciente
    return reglas.find(r => r.importe === null || r.importe === undefined || Math.abs(r.importe - mov.importe) < 0.005);
  }

  /** Importe previsto de un destino en el mes m (lo escrito a mano si lo hay; si no, el previsto). */
  function previstoDe(anio, d, m) {
    if (d.tipo === 'concepto') {
      const c = (anio.conceptos || []).find(x => x.id === d.id) || {};
      const e = ((anio.valores || {})[d.id] || {})[m] || {};
      return e.real !== undefined && e.real !== null && e.real !== '' && !e.banco ? Number(e.real) : Number(c.importe) || 0;
    }
    if (d.tipo === 'ingreso') return Number(((anio.ingresos || []).find(x => x.id === d.id) || {}).importe) || 0;
    if (d.tipo === 'extra') return Number(((anio.extras || []).find(x => x.id === d.id) || {}).importe) || 0;
    return 0;
  }

  function guardarRegla(catalogo, mov, destino, conImporte) {
    catalogo.reglasBanco = catalogo.reglasBanco || [];
    const rep = destino.tipo === 'reparto';
    const r = { id: 'r' + Date.now().toString(36), patron: patron(mov), cuentaId: mov.cuentaId, importe: conImporte || rep ? mov.importe : null,
      destino: rep ? { tipo: 'reparto', partes: destino.partes.map(p => ({ tipo: p.tipo, id: p.id, importe: p.importe })) } : { tipo: destino.tipo, id: destino.id || null } };
    catalogo.reglasBanco = catalogo.reglasBanco.filter(x => !(x.patron === r.patron && x.cuentaId === r.cuentaId && x.importe === r.importe));
    catalogo.reglasBanco.push(r);
    return r;
  }

  // ---------- Propuestas ----------
  const dias = (a, b) => Math.abs((Date.parse(a) - Date.parse(b)) / 86400000);
  const mesDe = f => Number(f.slice(5, 7));
  const igual = (a, b) => Math.abs(Math.abs(a) - Math.abs(b)) < 0.005;
  /** ¿Sigue existiendo el destino en este año? */
  function destinoValido(catalogo, anio, d) {
    if (!d) return false;
    if (d.tipo === 'ignorar') return true;
    if (d.tipo === 'reparto') return (d.partes || []).length > 0 && d.partes.every(p => destinoValido(catalogo, anio, p));
    if (d.tipo === 'concepto') return (anio.conceptos || []).some(c => c.id === d.id);
    if (d.tipo === 'ingreso') return (anio.ingresos || []).some(c => c.id === d.id);
    if (d.tipo === 'extra') return (anio.extras || []).some(c => c.id === d.id);
    if (d.tipo === 'traspaso') return (anio.transferencias || []).some(c => c.id === d.id);
    if (d.tipo === 'cargo') return catalogo.cuentas.some(c => c.id === d.id && C().esTarjeta(c));
    return false;
  }

  /**
   * Propuestas para todos los movimientos sin asignar, por orden de fecha. Por coincidencia de importe, un mismo
   * gasto de un mes, extra o traspaso no se propone dos veces (las reglas sí pueden repetirse).
   * Devuelve { idMovimiento: propuesta }.
   */
  function proponerTodos(catalogo, anio) {
    const usados = new Set();
    (anio.movimientosBanco || []).forEach(m => aportes(m).forEach(p => usados.add(p.tipo + ':' + p.id + (p.tipo === 'concepto' || p.tipo === 'ingreso' ? ':' + mesDe(m.fecha) : ''))));
    const out = {};
    (anio.movimientosBanco || []).filter(m => !m.asignado).forEach(m => {
      const p = proponer(catalogo, anio, m, usados);
      if (!p) return;
      out[m.id] = p;
      if (p.motivo !== 'regla') (p.tipo === 'reparto' ? p.partes : [p]).forEach(q => usados.add(q.tipo + ':' + q.id + (q.tipo === 'concepto' || q.tipo === 'ingreso' ? ':' + mesDe(m.fecha) : '')));
    });
    return out;
  }

  /** Propuesta para un movimiento sin asignar: { tipo, id, motivo } o null. usados: destinos ya cogidos. */
  function proponer(catalogo, anio, mov, usados = new Set()) {
    const regla = reglaPara(catalogo, mov);
    if (regla && destinoValido(catalogo, anio, regla.destino)) return Object.assign({ motivo: 'regla' }, regla.destino);
    const m = mesDe(mov.fecha);
    // Mismo texto que un reparto guardado pero otro importe: se propone el mismo reparto con los importes previstos
    // de cada gasto, para revisarlo antes de aceptar.
    const rep = reglaPara(catalogo, mov, true);
    if (rep && destinoValido(catalogo, anio, rep.destino)) {
      const partes = rep.destino.partes.map(p => ({ tipo: p.tipo, id: p.id, importe: r2(previstoDe(anio, p, m) || Math.abs(Number(p.importe) || 0)) }));
      const suma = r2(partes.reduce((t, p) => t + p.importe, 0));
      return { tipo: 'reparto', partes, motivo: igual(suma, mov.importe) ? 'regla' : 'revisar' };
    }
    const libre = (tipo, id, porMes) => !usados.has(tipo + ':' + id + (porMes ? ':' + m : ''));
    // Cargo de una tarjeta que se paga desde esta cuenta
    if (mov.importe < 0) {
      for (const cu of catalogo.cuentas.filter(c => C().esTarjeta(c) && c.pagaDesde === mov.cuentaId)) {
        const cargo = C().cargosTarjeta(catalogo, anio, cu.id, true).find(l => l.mes === m);
        if (cargo && libre('cargo', cu.id) && (igual(cargo.importe, mov.importe) || sinAcentos(mov.texto).toLowerCase().includes('card'))) return { tipo: 'cargo', id: cu.id, motivo: 'importe' };
      }
    }
    // Traspaso apuntado
    const tr = (anio.transferencias || []).find(t => igual(t.importe, mov.importe) && dias(t.fecha, mov.fecha) <= 4 &&
      ((mov.importe < 0 && t.origen === mov.cuentaId) || (mov.importe > 0 && t.destino === mov.cuentaId)) &&
      !(anio.movimientosBanco || []).some(x => x.cuentaId === mov.cuentaId && aportes(x).some(p => p.tipo === 'traspaso' && p.id === t.id)));
    if (tr) return { tipo: 'traspaso', id: tr.id, motivo: 'importe' };
    // Ingreso
    if (mov.importe > 0) {
      const ing = (anio.ingresos || []).find(g => g.cuentaId === mov.cuentaId && libre('ingreso', g.id, true) && igual(g.importe, mov.importe));
      if (ing) return { tipo: 'ingreso', id: ing.id, motivo: 'importe' };
      const delMes = (anio.ingresos || []).filter(g => g.cuentaId === mov.cuentaId && (g.meses || []).includes(m));
      if (delMes.length > 1 && igual(delMes.reduce((t, g) => t + (Number(g.importe) || 0), 0), mov.importe)) return { tipo: 'reparto', partes: delMes.map(g => ({ tipo: 'ingreso', id: g.id, importe: Number(g.importe) || 0 })), motivo: 'importe' };
      return null;
    }
    // Gasto: misma cuenta (o tarjeta que paga), importe previsto y día cercano
    const diaDe = c => anio.anio + '-' + String(m).padStart(2, '0') + '-' + String(Math.min(28, Number(c.dia) || 1)).padStart(2, '0');
    const cands = (anio.conceptos || []).filter(c => {
      if (c.cuentaId !== mov.cuentaId || !libre('concepto', c.id, true)) return false;
      const e = ((anio.valores || {})[c.id] || {})[m] || {};
      if (e.banco) return false;
      const conocido = e.real !== undefined && e.real !== null && e.real !== '';
      const esperado = conocido ? Number(e.real) : Number(c.importe) || 0;
      if (!esperado || !igual(esperado, mov.importe)) return false;
      // Si el importe del mes ya lo has escrito, vale cualquier día del mes.
      if (conocido) return true;
      return !c.dia || dias(mov.fecha, anio.anio + '-' + String(m).padStart(2, '0') + '-' + String(Math.min(28, c.dia)).padStart(2, '0')) <= 6;
    });
    cands.sort((a, b) => (a.dia ? 0 : 1) - (b.dia ? 0 : 1) || dias(mov.fecha, diaDe(a)) - dias(mov.fecha, diaDe(b)));
    if (cands.length) return { tipo: 'concepto', id: cands[0].id, motivo: 'importe' };
    // Extra con el mismo importe y fecha cercana
    if (mov.importe < 0) {
      const x = C().extrasDelAnio(anio).filter(e => e.cuentaId === mov.cuentaId && !e.banco && libre('extra', e.id) && igual(e.importe, mov.importe) && dias(C().fechaExtra(e, anio), mov.fecha) <= 10)
        .sort((a, b) => dias(C().fechaExtra(a, anio), mov.fecha) - dias(C().fechaExtra(b, anio), mov.fecha))[0];
      if (x) return { tipo: 'extra', id: x.id, motivo: 'importe' };
    }
    return null;
  }

  /**
   * Lo que aporta un movimiento a cada destino: [{ tipo, id, importe }] con el signo del movimiento.
   * Un movimiento repartido (asignado.tipo === 'reparto') aporta a cada parte su importe.
   */
  function aportes(m) {
    if (!m.asignado) return [];
    if (m.asignado.tipo === 'reparto') {
      const sg = m.importe < 0 ? -1 : 1;
      return (m.asignado.partes || []).map(p => ({ tipo: p.tipo, id: p.id, importe: r2(sg * Math.abs(Number(p.importe) || 0)) }));
    }
    return [{ tipo: m.asignado.tipo, id: m.asignado.id, importe: m.importe }];
  }

  // ---------- Aplicar decisiones ----------
  /** Recalcula lo que aporta el banco a un destino (gasto de un mes, extra, ingreso de un mes, cargo de tarjeta). */
  function recalcular(anio, d, mes) {
    const movs = [];
    (anio.movimientosBanco || []).forEach(m => {
      if (mes !== undefined && mesDe(m.fecha) !== mes) return;
      aportes(m).filter(p => p.tipo === d.tipo && p.id === d.id).forEach(p => movs.push(Object.assign({}, m, { importe: p.importe })));
    });
    if (d.tipo === 'concepto') {
      anio.valores[d.id] = anio.valores[d.id] || {};
      const e = anio.valores[d.id][mes];
      if (movs.length) {
        const antes = e && e.banco ? e.antes : (e ? JSON.parse(JSON.stringify(e)) : null);
        const pagos = movs.map(m => ({ mov: m.id, cuentaId: m.cuentaId, fecha: m.fecha, importe: r2(-m.importe) }));
        anio.valores[d.id][mes] = { real: r2(pagos.reduce((t, p) => t + p.importe, 0)), pagado: true, banco: true, pagos, antes, pausa: e && e.pausa ? true : undefined };
      } else if (e && e.banco) {
        if (e.antes) anio.valores[d.id][mes] = e.antes; else delete anio.valores[d.id][mes];
      }
    } else if (d.tipo === 'ingreso') {
      anio.ingresosValores[d.id] = anio.ingresosValores[d.id] || {};
      const e = anio.ingresosValores[d.id][mes];
      if (movs.length) {
        const antes = e && e.banco ? e.antes : (e ? JSON.parse(JSON.stringify(e)) : null);
        anio.ingresosValores[d.id][mes] = { real: r2(movs.reduce((t, m) => t + m.importe, 0)), banco: true, movs: movs.map(m => m.id), antes };
      } else if (e && e.banco) {
        if (e.antes) anio.ingresosValores[d.id][mes] = e.antes; else delete anio.ingresosValores[d.id][mes];
      }
    } else if (d.tipo === 'extra') {
      const x = anio.extras.find(e => e.id === d.id);
      if (!x) return;
      if (movs.length) {
        if (!x.banco) x.antes = { importe: x.importe, fecha: x.fecha, mes: x.mes, cuentaId: x.cuentaId, real: x.real, pagado: x.pagado };
        const m = movs[0];
        Object.assign(x, { importe: r2(-movs.reduce((t, mv) => t + mv.importe, 0)), fecha: m.fecha, mes: mesDe(m.fecha), cuentaId: m.cuentaId, real: true, pagado: true, banco: true });
      } else if (x.banco) {
        if (x.desdeBanco) anio.extras = anio.extras.filter(e => e.id !== x.id);
        else { Object.assign(x, x.antes || {}); delete x.antes; delete x.banco; }
      }
    } else if (d.tipo === 'traspaso') {
      const t = anio.transferencias.find(e => e.id === d.id);
      if (!t) return;
      if (!movs.length && t.desdeBanco) anio.transferencias = anio.transferencias.filter(e => e.id !== t.id);
      else if (movs.length) t.banco = true; else delete t.banco;
    } else if (d.tipo === 'cargo') {
      anio.cargosTarjeta = anio.cargosTarjeta || {};
      const fijos = anio.cargosTarjeta[d.id] = anio.cargosTarjeta[d.id] || {};
      if (movs.length) fijos[mes] = r2(-movs.reduce((t, m) => t + m.importe, 0)); else delete fijos[mes];
    }
  }

  /**
   * Asigna un movimiento a un destino { tipo, id } o lo reparte: { tipo: 'reparto', partes: [{ tipo, id, importe }] }
   * (las partes deben sumar el importe del movimiento).
   */
  function asignar(anio, movId, destino) {
    const m = (anio.movimientosBanco || []).find(x => x.id === movId);
    if (!m) return;
    if (m.asignado) desasignar(anio, movId);
    m.asignado = destino.tipo === 'reparto'
      ? { tipo: 'reparto', partes: destino.partes.map(p => ({ tipo: p.tipo, id: p.id, importe: r2(Math.abs(Number(p.importe) || 0)) })) }
      : { tipo: destino.tipo, id: destino.id || null };
    aportes(m).filter(p => p.tipo !== 'ignorar').forEach(p => recalcular(anio, p, mesDe(m.fecha)));
  }

  function desasignar(anio, movId) {
    const m = (anio.movimientosBanco || []).find(x => x.id === movId);
    if (!m || !m.asignado) return;
    const partes = aportes(m);
    m.asignado = null;
    partes.filter(p => p.tipo !== 'ignorar').forEach(p => recalcular(anio, p, mesDe(m.fecha)));
  }

  /** Crea un extra a partir de un movimiento y se lo asigna. */
  function crearExtra(anio, movId, nombre, partida) {
    const m = anio.movimientosBanco.find(x => x.id === movId);
    const x = { id: 'x' + Date.now().toString(36), nombre, partida, cuentaId: m.cuentaId, fecha: m.fecha, mes: mesDe(m.fecha), importe: r2(-m.importe), real: true, pagado: true, desdeBanco: true };
    anio.extras.push(x);
    asignar(anio, movId, { tipo: 'extra', id: x.id });
    return x;
  }

  /** Crea un traspaso a partir de un movimiento (la otra cuenta la indica el usuario) y se lo asigna. */
  function crearTraspaso(anio, movId, otraCuenta, nota) {
    const m = anio.movimientosBanco.find(x => x.id === movId);
    const t = { id: 't' + Date.now().toString(36), fecha: m.fecha, origen: m.importe < 0 ? m.cuentaId : otraCuenta, destino: m.importe < 0 ? otraCuenta : m.cuentaId, importe: r2(Math.abs(m.importe)), nota: nota || m.texto, desdeBanco: true };
    anio.transferencias.push(t);
    asignar(anio, movId, { tipo: 'traspaso', id: t.id });
    return t;
  }

  /**
   * Pagos previstos que aún no han aparecido en el banco: gastos y extras de la cuenta con fecha hasta el último
   * movimiento importado de esa cuenta, sin marcar como pagados.
   */
  function previstosSinMovimiento(catalogo, anio) {
    const out = [];
    const ultimo = {};
    (anio.movimientosBanco || []).forEach(m => { if (!ultimo[m.cuentaId] || m.fecha > ultimo[m.cuentaId]) ultimo[m.cuentaId] = m.fecha; });
    Object.keys(ultimo).forEach(cuentaId => {
      C().movimientosCuenta(catalogo, anio, cuentaId, { simulacion: true }).forEach(mv => {
        if (mv.pagado || mv.importe >= 0 || mv.fecha > ultimo[cuentaId] || / \(falta\)$/.test(mv.nombre)) return;
        out.push({ cuentaId, fecha: mv.fecha, nombre: mv.nombre, importe: r2(-mv.importe) });
      });
    });
    return out.sort((a, b) => a.fecha.localeCompare(b.fecha));
  }

  global.Banco = { leer, importar, proponer, proponerTodos, aportes, asignar, desasignar, crearExtra, crearTraspaso, guardarRegla, reglaPara, patron, previstosSinMovimiento, destinoValido };
})(typeof window !== 'undefined' ? window : globalThis);
