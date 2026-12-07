/* Datos de prueba ficticios (sin datos personales) para revisar el diseño. */
(function (global) {
  'use strict';

  function demo() {
    const catalogo = {
      version: 1,
      cuentas: [
        { id: 'principal', nombre: 'Cuenta principal', color: '#2563eb' },
        { id: 'secundaria', nombre: 'Cuenta secundaria', color: '#9333ea' },
        { id: 'ahorro', nombre: 'Ahorro', color: '#0d9488' }
      ],
      partidas: ['Vivienda', 'Suministros', 'Comida', 'Seguros', 'Vehículo', 'Impuestos',
        'Salud', 'Regalos', 'Ocio', 'Bancos', 'Familia', 'Extras'],
      modosPago: ['Recibo', 'Tarjeta', 'Transferencia', 'Bizum', 'Cajero', 'Efectivo']
    };

    let n = 0;
    const c = (nombre, partida, cuentaId, frecuencia, importe, extra = {}) => Object.assign({
      id: 'c' + (++n), nombre, partida, cuentaId, frecuencia, importe,
      mesPago: 1, dia: 1, modoPago: 'Recibo', pendiente: false, notas: ''
    }, extra);

    const conceptos = [
      c('Hipoteca', 'Vivienda', 'principal', 'M', 650, { dia: 1 }),
      c('Comida casa', 'Comida', 'secundaria', 'M', 450, { modoPago: 'Cajero' }),
      c('Comida fuera', 'Comida', 'principal', 'M', 90, { dia: 5, modoPago: 'Tarjeta' }),
      c('Internet y móvil', 'Suministros', 'principal', 'M', 45, { dia: 8 }),
      c('Luz', 'Suministros', 'principal', 'MH', 55, { dia: 28, notas: 'Cuota fija; la factura real varía' }),
      c('Agua', 'Suministros', 'principal', 'T', 54, { mesPago: 2, dia: 10 }),
      c('Basuras', 'Suministros', 'principal', 'C', 40, { mesPago: 5, dia: 10 }),
      c('Leña', 'Suministros', 'principal', 'A', 900, { mesPago: 9, dia: 15, modoPago: 'Transferencia' }),
      c('Seguro hogar', 'Seguros', 'principal', 'A', 280, { mesPago: 11, dia: 16 }),
      c('Seguro salud', 'Seguros', 'principal', 'T', 150, { mesPago: 1, dia: 1 }),
      c('Seguro coche', 'Seguros', '', 'A', 0, { pendiente: true, notas: 'Falta saber banco, mes e importe' }),
      c('Gasolina', 'Vehículo', 'principal', 'M', 160, { dia: 10, modoPago: 'Tarjeta' }),
      c('Mantenimiento coche', 'Vehículo', 'secundaria', 'S', 250, { mesPago: 3, dia: 12, modoPago: 'Tarjeta' }),
      c('Impuesto circulación', 'Impuestos', 'principal', 'A', 70, { mesPago: 5, dia: 12 }),
      c('Contribución urbana', 'Impuestos', 'secundaria', 'A', 240, { mesPago: 10, dia: 6 }),
      c('Dentista', 'Salud', 'secundaria', 'S', 150, { mesPago: 1, dia: 15, modoPago: 'Tarjeta' }),
      c('Gimnasio', 'Salud', 'principal', 'M', 35, { dia: 13, modoPago: 'Tarjeta' }),
      c('Regalo cumpleaños A', 'Regalos', 'principal', 'A', 100, { mesPago: 5, dia: 10, modoPago: 'Tarjeta' }),
      c('Regalo cumpleaños B', 'Regalos', 'principal', 'A', 100, { mesPago: 11, dia: 10, modoPago: 'Tarjeta' }),
      c('Plataformas', 'Ocio', 'principal', 'M', 22, { dia: 12, modoPago: 'Tarjeta' }),
      c('Ocio', 'Ocio', 'principal', 'V', 0, { modoPago: 'Tarjeta' }),
      c('Comisiones', 'Bancos', 'secundaria', 'T', 12, { mesPago: 3 }),
      c('Asignación hijos', 'Familia', 'principal', 'M', 150, { dia: 3, modoPago: 'Bizum' }),
      c('Otros', 'Extras', 'principal', 'V', 0, { modoPago: 'Cajero' })
    ];
    const id = nombre => conceptos.find(x => x.nombre === nombre).id;

    const anio = {
      anio: 2027,
      saldosIniciales: { principal: 1500, secundaria: 400, ahorro: 12000 },
      huchasIniciales: {},
      conceptos,
      ingresos: [
        { id: 'i1', nombre: 'Nómina 1', cuentaId: 'principal', importe: 2400, meses: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] },
        { id: 'i2', nombre: 'Paga extra', cuentaId: 'principal', importe: 2400, meses: [6, 12] },
        { id: 'i3', nombre: 'Alquiler cobrado', cuentaId: 'principal', importe: 500, meses: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] },
        { id: 'i4', nombre: 'Nómina 2', cuentaId: 'secundaria', importe: 1400, meses: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] }
      ],
      valores: {
        [id('Luz')]: { 1: { real: 120 }, 2: { real: 98.4 } },
        [id('Gimnasio')]: { 1: { pausa: true }, 2: { pausa: true }, 3: { pausa: true } },
        [id('Dentista')]: { 1: { real: 100 } },
        [id('Ocio')]: { 1: { real: 64.5 } }
      },
      ingresosValores: {},
      extras: [
        { id: 'x1', nombre: 'Tarjeta: gastos de Navidad', partida: 'Extras', cuentaId: 'principal', fecha: '2027-01-05', mes: 1, importe: 850, real: true },
        { id: 'x2', nombre: 'Carné de conducir', partida: 'Familia', cuentaId: 'principal', fecha: '2027-04-15', mes: 4, importe: 350, real: false }
      ]
    };
    return { catalogo, anio };
  }

  global.Demo = { demo };
})(window);
