// Pruebas del motor de cálculo (js/calc.js) con los datos de demostración (js/demo.js).
// No usan datos reales ni navegador. Uso: node --test pruebas/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const raiz = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
globalThis.window = globalThis;
require(path.join(raiz, 'js/calc.js'));
require(path.join(raiz, 'js/demo.js'));
const C = globalThis.Calc;
C.hoy = '2027-06-15'; // fecha fija: las pruebas no dependen del día en que se ejecutan

const nuevo = () => globalThis.Demo.demo();
const concepto = (anio, nombre) => anio.conceptos.find(c => c.nombre === nombre);
const cerca = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.005, `${msg}: ${a} ≠ ${b}`);

test('Hucha de un pago anual: reparte hasta el pago y después ahorra para el siguiente (Leña 900 € en septiembre)', () => {
  const { anio } = nuevo();
  const m = C.calcularConcepto(concepto(anio, 'Leña'), anio).meses;
  for (let i = 0; i < 8; i++) cerca(m[i].coste, 100, `aportación ${C.MESES[i]}`);
  cerca(m[8].coste, 900, 'el mes del pago cuenta el pago completo');
  cerca(m[8].hucha, 0, 'la hucha se vacía al pagar');
  for (let i = 9; i < 12; i++) cerca(m[i].coste, 75, `después del pago, 900/12 (${C.MESES[i]})`);
});

test('Pausa: un concepto en pausa no cuesta nada esos meses (Gimnasio enero–marzo)', () => {
  const { anio } = nuevo();
  const m = C.calcularConcepto(concepto(anio, 'Gimnasio'), anio).meses;
  [0, 1, 2].forEach(i => assert.equal(m[i].coste, 0));
  cerca(m[3].coste, 35, 'abril');
});

test('Importe escrito a mano sustituye a lo previsto (Luz enero 120 €)', () => {
  const { anio } = nuevo();
  const m = C.calcularConcepto(concepto(anio, 'Luz'), anio).meses;
  cerca(m[0].coste, 120, 'enero');
  cerca(m[2].coste, 55, 'marzo, sin dato: la cuota');
});

test('Pago parcial del banco: hasta fin de mes cuenta lo pagado + lo que falta; después, solo lo pagado', () => {
  const { anio } = nuevo();
  const g = concepto(anio, 'Gasolina'); // 160 €/mes
  anio.valores[g.id] = { 6: { real: 40, pagado: true, banco: true, pagos: [{ cuentaId: 'principal', fecha: '2027-06-03', importe: 40 }] } };
  C.hoy = '2027-06-15';
  let r = C.calcularConcepto(g, anio).meses[5];
  cerca(r.pendiente, 120, 'falta');
  cerca(r.coste, 160, 'coste del mes');
  C.hoy = '2027-07-01';
  r = C.calcularConcepto(g, anio).meses[5];
  assert.ok(!r.pendiente, 'acabado el mes no falta nada');
  cerca(r.coste, 40, 'solo lo pagado');
  C.hoy = '2027-06-15';
});

test('Tesorería: el diario acaba con el mismo saldo que el resumen por banco (real y simulación)', () => {
  const { catalogo, anio } = nuevo();
  // Marca algunos pagos como hechos para que Tesorería tenga movimientos reales.
  anio.valores[concepto(anio, 'Hipoteca').id] = { 1: { real: 650, pagado: true }, 2: { real: 650, pagado: true } };
  anio.ingresosValores = { i1: { 1: { cobrado: true } } };
  for (const sim of [false, true]) {
    const res = C.calcularAnio(catalogo, anio, { simulacion: sim });
    const d = C.diario(catalogo, anio, { simulacion: sim, conPrevistos: !sim });
    const fin = {};
    d.forEach(mv => { fin[mv.cuentaId] = sim ? mv.saldoEstimado : mv.saldoReal; });
    Object.entries(fin).forEach(([k, v]) => cerca(v, res.porCuenta[k].saldoLibre[11], `${sim ? 'simulación' : 'real'} ${k}`));
    for (let i = 1; i < d.length; i++) assert.ok(d[i - 1].fecha <= d[i].fecha, 'en orden de fecha');
  }
});

test('Huchas en Tesorería: lo apartado por banco cuadra con el presupuesto y no cambia el saldo', () => {
  const { catalogo, anio } = nuevo();
  const h = C.movimientosHucha(catalogo, anio);
  assert.ok(h.filas.length > 0);
  assert.ok(h.filas.every(f => f.hucha && f.vence >= f.fecha.slice(0, 7)), 'cada fila lleva la fecha del pago');
  const res = C.calcularAnio(catalogo, anio, {});
  const acum = Object.assign({}, h.iniciales);
  for (let m = 1; m <= 12; m++) {
    h.filas.filter(f => Number(f.fecha.slice(5, 7)) === m).forEach(f => { acum[f.cuentaId] = C.r2((acum[f.cuentaId] || 0) + f.importe); });
    Object.keys(res.porCuenta).forEach(k => cerca(acum[k] || 0, res.porCuenta[k].reservado[m - 1], `apartado ${k} en ${C.MESES[m - 1]}`));
  }
  // El diario no incluye las filas de hucha: el saldo no cambia por apartar.
  assert.ok(C.diario(catalogo, anio, { simulacion: true }).every(mv => !mv.hucha));
});

test('Simulación: los cambios van aparte, no tocan lo real y se pueden deshacer', () => {
  const { catalogo, anio } = nuevo();
  const real = JSON.stringify(anio);
  const luz = concepto(anio, 'Luz');
  const copia = C.aplicarSimulacion(anio);
  copia.valores[luz.id][3] = { real: 300 };
  anio.simulacion = C.diferenciasSimulacion(copia, anio);
  assert.equal(C.cambiosSimulacion(anio), 1);
  assert.ok(C.simulado(anio, 'valores', luz.id, 3));
  const sim = C.aplicarSimulacion(anio);
  cerca(C.calcularConcepto(luz, sim).meses[2].coste, 300, 'la simulación usa el cambio');
  cerca(C.calcularConcepto(luz, anio).meses[2].coste, 55, 'lo real no cambia');
  C.quitarSimulacion(anio, 'valores', luz.id, 3);
  assert.equal(anio.simulacion, undefined);
  assert.equal(JSON.stringify(anio), real, 'deshecho, el año vuelve a ser el real');
  assert.ok(catalogo);
});

test('Fecha propia de un mes: solo vale una fecha AAAA-MM-DD', () => {
  const mapa = { a: { 3: { fecha: '2027-03-20' } }, b: { 3: { fecha: '20/03/2027' } } };
  assert.equal(C.fechaMes(mapa, 'a', 3), '2027-03-20');
  assert.ok(!C.fechaMes(mapa, 'b', 3));
  assert.equal(C.fechaDia(2027, 2, 31), '2027-02-28', 'el día se ajusta al último del mes');
});

test('Tarjeta: las compras se cargan en la cuenta que la paga el día de cargo, con lo comprado hasta el corte', () => {
  const { catalogo, anio } = nuevo();
  catalogo.cuentas.push({ id: 'tarjeta', nombre: 'Tarjeta', color: '#000', tipo: 'tarjeta', pagaDesde: 'principal', diaCorte: 27, diaCargo: 1 });
  anio.extras.push({ id: 'x9', nombre: 'Compra', partida: 'Extras', cuentaId: 'tarjeta', fecha: '2027-03-10', importe: 200, real: true });
  const cargos = C.cargosTarjeta(catalogo, anio, 'tarjeta', true);
  const abril = cargos.find(c => c.mes === 4);
  assert.ok(abril, 'hay cargo en abril');
  cerca(abril.importe, 200, 'cargo de abril');
  assert.equal(abril.fecha, '2027-04-01');
  assert.equal(abril.origen, 'principal');
  assert.equal(C.cuentaPresupuesto(catalogo, 'tarjeta'), 'principal', 'en el presupuesto cuenta en la cuenta que paga');
});

test('Paso de año: los pagos sin pagar se traen al año siguiente como extras, en el mes elegido y sin repetirse', () => {
  const { catalogo, anio } = nuevo();
  const luz = concepto(anio, 'Luz'), hipoteca = concepto(anio, 'Hipoteca');
  anio.valores[hipoteca.id] = { 12: { real: 650, pagado: true } }; // diciembre pagado: no se trae
  const pend = C.pendientesArrastre(catalogo, anio);
  const pLuz = pend.find(p => p.clave === `concepto:${luz.id}:12`);
  assert.ok(pLuz, 'la luz de diciembre sin pagar se ofrece');
  cerca(pLuz.importe, 55, 'importe pendiente');
  assert.ok(!pend.some(p => p.clave === `concepto:${hipoteca.id}:12`), 'lo pagado no se ofrece');

  const sig = C.crearAnioSiguiente(catalogo, anio);
  const antes = C.calcularAnio(catalogo, sig).total.gastos[2];
  sig.extras.push(C.extraDePendiente(pLuz, anio, sig, 3, 'xp1')); // pagarlo en marzo
  const x = sig.extras[0];
  assert.equal(x.fecha, `2028-03-${String(luz.dia || 1).padStart(2, '0')}`);
  assert.equal(x.nombre, 'Luz (pendiente de 2027)');
  cerca(C.calcularAnio(catalogo, sig).total.gastos[2] - antes, 55, 'cuenta en el presupuesto de marzo');
  cerca(C.calcularAnio(catalogo, sig).total.gastos[0] - C.calcularAnio(catalogo, C.crearAnioSiguiente(catalogo, anio)).total.gastos[0], 0, 'y no en enero');
  assert.equal(C.calcularAnio(catalogo, sig).total.salidas[2], C.calcularAnio(catalogo, C.crearAnioSiguiente(catalogo, anio)).total.salidas[2], 'sin pagar no sale del banco en Tesorería');
  assert.ok(!C.pendientesArrastre(catalogo, anio, sig).some(p => p.clave === pLuz.clave), 'si ya está traído no se ofrece otra vez');
  // Mes anterior al inicio del año destino: se ajusta al primero.
  sig.mesInicio = 2;
  assert.equal(C.extraDePendiente(pLuz, anio, sig, 1, 'xp2').mes, 2);
});
