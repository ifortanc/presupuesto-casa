// Prueba de la app en un navegador sin ventana (Edge o Chrome), con los datos de demostración.
// No usa OneDrive ni datos reales: el perfil del navegador es temporal y se borra al acabar.
// Uso: node pruebas/navegador.mjs   (NAVEGADOR=ruta\al\navegador.exe si no lo encuentra solo)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = 8098, CDP = 9352;
const CANDIDATOS = [process.env.NAVEGADOR,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/microsoft-edge'];
const exe = CANDIDATOS.find(p => p && fs.existsSync(p));
if (!exe) { console.error('No encuentro Edge ni Chrome. Indica la ruta con la variable NAVEGADOR.'); process.exit(2); }

// Servidor local de app/ (sin caché).
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const srv = http.createServer((req, res) => {
  let ruta = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (ruta.endsWith('/')) ruta += 'index.html';
  const f = path.join(RAIZ, path.normalize(ruta));
  if (!f.startsWith(RAIZ)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, d) => { if (e) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Type': TIPOS[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' }); res.end(d); });
}).listen(WEB, '127.0.0.1');

const perfil = fs.mkdtempSync(path.join(os.tmpdir(), 'presupuesto-prueba-'));
const nav = spawn(exe, ['--headless=new', '--disable-gpu', '--no-first-run', `--remote-debugging-port=${CDP}`, `--user-data-dir=${perfil}`, '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fallos = 0;
const salir = () => { try { nav.kill(); } catch {} srv.close(); setTimeout(() => { try { fs.rmSync(perfil, { recursive: true, force: true }); } catch {} process.exit(fallos ? 1 : 0); }, 800); };

let tg; for (let i = 0; i < 60; i++) { try { tg = await (await fetch(`http://127.0.0.1:${CDP}/json`)).json(); if (tg.some(t => t.type === 'page')) break; } catch {} await sleep(250); }
if (!tg) { console.error('El navegador no ha arrancado.'); fallos = 1; salir(); }
const ws = new WebSocket(tg.find(t => t.type === 'page').webSocketDebuggerUrl); await new Promise(r => ws.addEventListener('open', r));
let id = 0; const pend = new Map(), errores = [];
ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } if (m.method === 'Runtime.exceptionThrown') errores.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); });
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async x => { const r = await send('Runtime.evaluate', { expression: `(async()=>{${x}})()`, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result.result.value; };
const ir = async (q = '', ms = 1300) => { await send('Page.navigate', { url: `http://localhost:${WEB}/${q}` }); await sleep(ms); };
const movil = on => on ? send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }) : send('Emulation.clearDeviceMetricsOverride');
const comprobar = (cond, msg) => { if (!cond) throw new Error(msg); };
const paso = async (n, f) => { try { console.log('OK   ', n, (await f()) ?? ''); } catch (e) { fallos++; console.log('FALLO', n, '-', e.message.split('\n')[0]); } };

await send('Runtime.enable'); await send('Page.enable');
await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.alert = () => {}; window.confirm = () => true;' });
await ir();
await ev(`localStorage.clear(); localStorage.setItem('ui:anio', '2027'); localStorage.setItem('ui:plegado', '[]');`);

await paso('Arranca con los datos de demostración', async () => {
  await ir('', 1800);
  const n = await ev(`return document.querySelectorAll('.panel-inf tbody tr').length`);
  comprobar(n > 20, 'pocas filas en Presupuesto: ' + n);
  return n + ' filas en Presupuesto'; });

await paso('Todas las vistas y pestañas se dibujan', async () => {
  const out = [];
  for (const v of ['presupuesto', 'tesoreria', 'simulacion']) {
    await ir('?vista=' + v);
    const n = await ev(`return document.querySelectorAll('.panel-inf tbody tr').length`);
    comprobar(n > 0, v + ' vacía'); out.push(v + ' ' + n);
  }
  for (const t of ['conceptos', 'ingresos', 'extras', 'banco', 'ajustes']) {
    await ir('?tab=' + t, 900);
    comprobar(await ev(`return document.querySelector('#main').textContent.length > 50`), t + ' vacía'); out.push(t);
  }
  return out.join(' · '); });

await paso('Tesorería: en orden de fecha y una columna de saldo por banco', async () => {
  await ir('?vista=tesoreria');
  const r = await ev(`const fs = [...document.querySelectorAll('.lista-diario tbody tr:not(.mes-diario)')];
    return { n: fs.length, cols: document.querySelectorAll('.lista-diario td.saldo').length / Math.max(1, fs.length), dias: fs.filter(t => !t.classList.contains('fila-hucha')).map(t => t.children[0].textContent.split('/').reverse().join('')) }`);
  comprobar(r.n > 50, 'pocos movimientos: ' + r.n);
  comprobar(r.dias.every((d, i) => !i || r.dias[i - 1] <= d), 'no están en orden de fecha');
  comprobar(r.cols >= 2, 'faltan columnas de saldo');
  return r.n + ' filas, ' + r.cols + ' columnas de saldo'; });

await paso('Huchas: las filas no cambian el saldo y el filtro Tipo las quita y las pone', async () => {
  await ir('?vista=tesoreria');
  const igual = await ev(`const fs = [...document.querySelectorAll('.lista-diario tbody tr:not(.mes-diario)')];
    const sal = t => [...t.querySelectorAll('td.saldo')].map(x => x.textContent).join();
    const h = fs.filter(t => t.classList.contains('fila-hucha'));
    return h.length && h.every(t => { const p = fs[fs.indexOf(t) - 1]; return !p || sal(t) === sal(p); })`);
  comprobar(igual, 'una fila de hucha cambia el saldo (o no hay filas de hucha)');
  const marcar = async (valor, v) => { await ev(`document.querySelector('details[data-multi-filtro="tipos"]').open = true; const c = document.querySelector('[data-multi="tipos"][value="${valor}"]'); c.checked = ${v}; c.dispatchEvent(new Event('change', { bubbles: true }));`); await sleep(400); };
  await marcar('hucha', false);
  const sin = await ev(`return document.querySelectorAll('.lista-diario tr.fila-hucha').length`);
  await marcar('hucha', true);
  const con = await ev(`return document.querySelectorAll('.lista-diario tr.fila-hucha').length`);
  comprobar(sin === 0 && con > 0, `filtro Tipo: sin=${sin} con=${con}`);
  await ev(`localStorage.removeItem('ui:filtros2')`);
  return con + ' filas de hucha'; });

await paso('Simulación: un cambio se marca, no llega a Presupuesto y se puede deshacer', async () => {
  // Se cambia el año simulado como lo hace la app (diferencias guardadas en anio.simulacion).
  await ev(`const a = JSON.parse(localStorage.getItem('presupuesto:anio-2027.json'));
    const luz = a.conceptos.find(c => c.nombre === 'Luz');
    a.simulacion = { valores: { [luz.id]: { 3: { real: 999 } } } };
    localStorage.setItem('presupuesto:anio-2027.json', JSON.stringify(a));`);
  await ir('?vista=simulacion');
  const sim = await ev(`return document.body.textContent.includes('999,00')`);
  await ir('?vista=presupuesto');
  const pres = await ev(`const a = JSON.parse(localStorage.getItem('presupuesto:anio-2027.json')); const luz = a.conceptos.find(c => c.nombre === 'Luz'); return document.querySelector('td[data-concepto="' + luz.id + '"][data-mes="3"]').textContent`);
  comprobar(sim, 'la simulación no muestra el cambio');
  comprobar(!pres.includes('999'), 'el cambio de la simulación ha llegado a Presupuesto');
  await ev(`const a = JSON.parse(localStorage.getItem('presupuesto:anio-2027.json')); delete a.simulacion; localStorage.setItem('presupuesto:anio-2027.json', JSON.stringify(a));`);
  return 'Presupuesto marzo: ' + pres.trim(); });

await paso('Móvil: Presupuesto y Tesorería de un mes', async () => {
  await movil(true);
  await ir('?vista=presupuesto&mes=3');
  const p = await ev(`return document.querySelectorAll('.movil .item').length`);
  await ir('?vista=tesoreria&mes=3');
  const t = await ev(`return document.querySelectorAll('.movil .item').length`);
  await movil(false);
  comprobar(p > 5 && t > 5, `pocos elementos: presupuesto=${p} tesorería=${t}`);
  return `presupuesto ${p} · tesorería ${t}`; });

await paso('Estados con los nombres Estimado y Fijado (ordenador y móvil)', async () => {
  const salida = [];
  for (const m of [false, true]) {
    await movil(m);
    await ir(m ? '?vista=presupuesto&mes=3' : '?vista=presupuesto', 1500);
    await ev(m ? `document.querySelector('.movil .item[data-editar-celda], .movil .item').click()` : `document.querySelector('td[data-concepto][data-mes="3"]').click()`);
    await sleep(500);
    const t = await ev(`const d = document.querySelector('dialog'); return { abierto: d.open, texto: d.textContent, ph: [...d.querySelectorAll('input[name=real]')].map(i => i.placeholder).join('|') }`);
    comprobar(t.abierto, 'no se abre el diálogo del pago');
    comprobar(/^Estimado:/.test(t.ph) && t.texto.includes('Volver a lo estimado'), 'el diálogo no usa «Estimado»: ' + t.ph);
    comprobar(!/Calculado|Conocido/.test(t.texto), 'quedan nombres antiguos en el diálogo');
    await ev(`document.querySelector('dialog [data-accion=cancelar]').click()`);
    // Tesorería y Simulación: las etiquetas de estado usan los nombres nuevos, nunca la clave interna.
    for (const v of ['tesoreria', 'simulacion']) {
      await ir(`?vista=${v}` + (m ? '&mes=3' : ''), 1500);
      const e = await ev(m ? `return [...document.querySelectorAll('.movil .item .sub')].map(x => x.textContent).join(' | ')` : `return [...document.querySelectorAll('.etq')].map(x => x.textContent).join(' | ')`);
      comprobar(/estimado/i.test(e), `${v}: no sale «Estimado»: ` + e.slice(0, 120));
      comprobar(!/\b(calculado|previsto|conocido)\b/i.test(e), `${v}: sale un nombre antiguo: ` + e.slice(0, 120));
    }
    salida.push(m ? 'móvil' : 'ordenador');
  }
  await movil(false);
  await ir('?tab=extras', 1200);
  const x = await ev(`return document.body.textContent`);
  comprobar(!/Conocido|Calculado/.test(x) && x.includes('Fijado'), 'la pestaña Extras no usa los nombres nuevos');
  return salida.join(' · '); });

await paso('Móvil: desplegable para ir directo a un mes', async () => {
  await movil(true);
  await ir('?vista=presupuesto&mes=1', 1500);
  const antes = await ev(`const s = document.querySelector('.mes-nav select'); return { n: s.options.length, v: s.value, t: s.options[s.selectedIndex].textContent }`);
  comprobar(antes.n === 12 && antes.v === '1' && /^Enero/.test(antes.t), 'el desplegable no tiene los 12 meses: ' + JSON.stringify(antes));
  // De enero a diciembre de un solo gesto, en Presupuesto y en Tesorería.
  const salida = [];
  for (const v of ['presupuesto', 'tesoreria']) {
    await ir(`?vista=${v}&mes=1`, 1500);
    await ev(`const s = document.querySelector('.mes-nav select'); s.value = '12'; s.dispatchEvent(new Event('change', { bubbles: true }))`);
    await sleep(500);
    const d = await ev(`const s = document.querySelector('.mes-nav select'); return { v: s.value, t: s.options[s.selectedIndex].textContent, items: document.querySelectorAll('.movil .item').length, ancho: document.querySelector('.mes-nav').scrollWidth <= document.querySelector('.mes-nav').clientWidth + 1 }`);
    comprobar(d.v === '12' && /^Diciembre/.test(d.t) && d.items > 3 && d.ancho, `${v}: no llega a diciembre: ` + JSON.stringify(d));
    // Las flechas siguen funcionando desde ahí: «siguiente» da la vuelta a enero.
    await ev(`document.querySelector('[data-mes-nav="1"]').click()`); await sleep(400);
    comprobar(await ev(`return document.querySelector('.mes-nav select').value`) === '1', `${v}: la flecha ya no cambia de mes`);
    salida.push(v);
  }
  await movil(false);
  return salida.join(' · '); });

await paso('Instalable como app: manifiesto, iconos y programa sin conexión', async () => {
  await ir('', 2500);
  const m = JSON.parse((await send('Page.getAppManifest')).result.data || '{}');
  const errs = (await send('Page.getInstallabilityErrors')).result.installabilityErrors || [];
  const sw = await ev(`const r = await navigator.serviceWorker.getRegistration(); return !!(r && (r.active || r.installing || r.waiting))`);
  comprobar(m.display === 'standalone', 'manifiesto sin standalone');
  comprobar(!errs.length, 'errores de instalación: ' + errs.map(e => e.errorId).join());
  comprobar(sw, 'sin programa de la app (sw.js)');
  return m.name; });

await paso('Paso de año: los pagos sin pagar se traen al año siguiente (ordenador y móvil)', async () => {
  // Se marca la hipoteca de diciembre como pagada: esa no debe ofrecerse; las demás, sí.
  await ev(`const a = JSON.parse(localStorage.getItem('presupuesto:anio-2027.json'));
    const h = a.conceptos.find(c => c.nombre === 'Hipoteca'); a.valores[h.id] = Object.assign(a.valores[h.id] || {}, { 12: { real: 650, pagado: true } });
    localStorage.setItem('presupuesto:anio-2027.json', JSON.stringify(a)); localStorage.removeItem('presupuesto:anio-2028.json'); localStorage.setItem('ui:anio', '2027');`);
  const salida = [];
  for (const m of [false, true]) {
    if (m) await ev(`localStorage.removeItem('presupuesto:anio-2028.json'); localStorage.setItem('ui:anio', '2027');`);
    await movil(m);
    await ir('?tab=ajustes', 1600);
    await ev(`document.querySelector('[data-crear-anio]').click()`); await sleep(1500);
    const info = await ev(`const d = document.querySelector('dialog'); return { abierto: d.open, filas: d.querySelectorAll('.pend-fila').length, visible: d.querySelector('.pend-lista').offsetParent !== null, hip: [...d.querySelectorAll('.pend-fila')].some(f => /Hipoteca/.test(f.textContent) && f.querySelector('.imp').textContent.startsWith('Diciembre')), marcadas: d.querySelectorAll('.pend-fila input:checked').length, ancho: d.getBoundingClientRect().width, desborda: d.querySelector('form').scrollWidth > d.querySelector('form').clientWidth + 1 }`);
    comprobar(info.abierto && info.marcadas > 3, 'el diálogo no ofrece los pagos pendientes: ' + JSON.stringify(info));
    comprobar(info.visible && !info.hip && !info.desborda, 'diálogo mal: ' + JSON.stringify(info));
    // Ya no hay elección de saldos: siempre con lo pagado, y la lista de pendientes está siempre a la vista.
    const sinOpcion = await ev(`const d = document.querySelector('dialog'); return !d.querySelector('[name=cual]') && !/Estimado/.test(d.querySelector('table').textContent)`);
    comprobar(sinOpcion, 'el diálogo todavía ofrece pasar los saldos en modo «Estimado»');
    // La primera fila, a marzo; la segunda, sin traer.
    await ev(`const d = document.querySelector('dialog'); const m = [...d.querySelectorAll('.pend-fila input:checked')]; m[0].closest('.pend-fila').querySelector('select').value = '3'; m[1].checked = false; d.querySelector('[data-accion=guardar]').click()`);
    await sleep(1500);
    const r = await ev(`const a = JSON.parse(localStorage.getItem('presupuesto:anio-2028.json')); return { extras: a.extras.filter(x => x.deAnterior), modo: a.arrastre && a.arrastre.modo }`);
    comprobar(r.modo === 'real' && r.extras.length === info.marcadas - 1, 'extras traídos: ' + r.extras.length + ' de ' + info.marcadas);
    comprobar(r.extras[0].fecha.startsWith('2028-03-') && /\(pendiente de 2027\)$/.test(r.extras[0].nombre) && r.extras.every(x => !x.pagado), 'el extra no es como se esperaba: ' + JSON.stringify(r.extras[0]));
    await ir('?tab=extras', 1500);
    comprobar(await ev(`return document.body.textContent.includes('pendiente de 2027')`), 'no se ven en la pestaña Extras');
    await ir('?vista=presupuesto&mes=3', 1500);
    salida.push(`${m ? 'móvil' : 'ordenador'}: ${r.extras.length} traídos de ${info.filas} sin pagar`);
  }
  await movil(false);
  await ev(`localStorage.removeItem('presupuesto:anio-2028.json'); localStorage.setItem('ui:anio', '2027');`);
  return salida.join(' · '); });
await paso('Sin errores de JavaScript', async () => { comprobar(!errores.length, errores.join(' | ')); });
console.log(fallos ? `\n${fallos} prueba(s) con fallo` : '\nTodo bien');
salir();
