/* Interfaz de la aplicación. */
(function () {
  'use strict';

  const { MESES, MESES_CORTOS, FRECUENCIAS, usaHucha, calcularAnio, calcularIngreso, crearAnioSiguiente } = Calc;

  const S = {
    catalogo: null,
    anio: null, // año que se ve y se edita: el real o, en la vista Simulación, una copia con los cambios simulados
    real: null, // año real (lo que se guarda)
    anios: [],
    calc: null,
    vista: localStorage.getItem('ui:vista') || 'presupuesto',
    tab: 'meses',
    mes: new Date().getMonth() + 1
  };

  // ---------- Utilidades ----------
  const $ = sel => document.querySelector(sel);
  // useGrouping 'always': en español, por defecto, 3854 saldría sin punto de miles.
  const nf = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' });
  const fmt = n => (n === null || n === undefined || n === '') ? '' : nf.format(n);
  const fmtCelda = n => (!n ? '' : nf.format(n));
  const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const parseNum = s => {
    if (s === null || s === undefined) return null;
    let t = String(s).trim();
    if (t === '') return null;
    if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
    const n = Number(t);
    return Number.isFinite(n) ? n : NaN;
  };
  const fmtFecha = iso => iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : '';
  const fechaX = x => Calc.fechaExtra(x, S.anio);
  const mesX = x => Calc.mesExtra(x, S.anio);
  /** Extras del año abierto (con fecha desde el 1 de enero), ordenados por fecha. */
  const extrasAnio = () => Calc.extrasDelAnio(S.anio).sort((a, b) => fechaX(a).localeCompare(fechaX(b)));
  // Años que empiezan a mitad (p. ej. 2026 desde diciembre): los meses anteriores no existen.
  const ini = () => Calc.mesInicio(S.anio);
  const fuera = i => i + 1 < ini(); // i: índice de mes 0..11
  /** ¿Aparta dinero en hucha este concepto en el año abierto? (no en los años sin huchas) */
  const conHucha = c => usaHucha(c) && !S.anio.sinHuchas;
  const minFecha = () => `${S.anio.anio}-${String(ini()).padStart(2, '0')}-01`;
  const nombreInicio = () => `1 de ${MESES[ini() - 1].toLowerCase()}`;
  const nuevoId = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const cuenta = id => S.catalogo.cuentas.find(c => c.id === id);
  const nombreCuenta = id => (cuenta(id) || {}).nombre || 'Sin asignar';
  const colorCuenta = id => (cuenta(id) || {}).color || '#94a3b8';
  const estado = t => { $('#estado').textContent = t; };
  /** Mensaje breve que desaparece solo. */
  let tMensaje = null;
  function mensaje(t) {
    let el = $('#mensaje');
    if (!el) { el = document.createElement('div'); el.id = 'mensaje'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
    el.textContent = t;
    el.classList.add('visible');
    clearTimeout(tMensaje);
    tMensaje = setTimeout(() => el.classList.remove('visible'), 3500);
  }

  // ---------- Carga y guardado ----------
  async function iniciar() {
    // Permite abrir una vista concreta: index.html?vista=tesoreria&tab=meses&mes=6
    const qp = new URLSearchParams(location.search);
    if (['presupuesto', 'tesoreria', 'simulacion'].includes(qp.get('vista'))) S.vista = qp.get('vista');
    if (['meses', 'conceptos', 'ingresos', 'extras', 'banco', 'ajustes'].includes(qp.get('tab'))) S.tab = qp.get('tab');
    if (Number(qp.get('mes')) >= 1 && Number(qp.get('mes')) <= 12) S.mes = Number(qp.get('mes'));
    // Si se vuelve de entrar con Microsoft (contraseña ya comprobada), no se pide el PIN otra vez.
    let recienEntrado = false;
    if (Auth.configurado() && Auth.disponible() && new URLSearchParams(location.search).has('code')) {
      try {
        recienEntrado = await Auth.manejarRetorno();
        if (recienEntrado) { localStorage.setItem('auth:habia', '1'); estado('Sesión iniciada'); }
      } catch (e) {
        alert('No se ha podido iniciar sesión con Microsoft: ' + e.message);
      }
    }
    if (!recienEntrado) await Bloqueo.pedir({ alOlvidar: olvidoPin });
    Bloqueo.vigilar(bloquear);
    conectarEventos();
    if (Storage.almacen === 'onedrive' && !(await prepararOneDrive())) return;
    if (ofrecerOneDrive()) return pantallaBienvenida();
    await cargarDatos();
  }

  /**
   * Primera vez en un dispositivo (o en la app recién instalada, que en el iPhone guarda sus datos aparte de Safari):
   * en la web publicada no se cargan datos de ejemplo sin avisar, sino que se ofrece entrar con Microsoft.
   */
  const ofrecerOneDrive = () => Storage.almacen !== 'onedrive' && Auth.configurado() && Auth.disponible() &&
    location.protocol === 'https:' && !localStorage.getItem('local:elegido');
  function pantallaBienvenida() {
    pantalla(`<h2>Presupuesto de casa</h2>
      <p>Vuestros datos están en OneDrive. Entra con tu cuenta Microsoft para verlos y editarlos desde este dispositivo.</p>
      <div class="fila-botones">
        <button type="button" class="btn" data-od="empezar">Entrar con Microsoft</button>
        <button type="button" class="btn sec" data-od="local">Probar con datos de ejemplo en este dispositivo</button>
      </div>
      <p class="ayuda">Después, en Ajustes, puedes poner un PIN para este dispositivo.</p>`);
  }

  /**
   * En un año que empieza a mitad (p. ej. 2026 desde diciembre) se quitan de las tablas anuales
   * las columnas de los meses que no existen. Columnas: 0 concepto, 1 partida, 2 día, 3 cuenta, 4 frec., 5 importe, 6-17 meses, 18 total.
   */
  function quitarMesesFuera(raiz) {
    const n = ini() - 1;
    if (!n) return;
    const quitar = i => i >= 6 && i < 6 + n;
    raiz.querySelectorAll('table.anual').forEach(tb => {
      const ancho = parseFloat(getComputedStyle(tb).width);
      tb.querySelectorAll('col').forEach((c, i) => { if (quitar(i)) c.remove(); });
      tb.querySelectorAll('tr').forEach(tr => [...tr.children].forEach((td, i) => { if (quitar(i)) td.remove(); }));
      tb.style.width = (ancho - 86 * n) + 'px';
    });
  }

  /** Mes siguiente o anterior, sin salir de los meses del año. */
  function moverMes(m, paso) {
    const n = 13 - ini();
    return ini() + ((m - ini() + paso) % n + n) % n;
  }

  // ---------- Bloqueo con PIN ----------
  function bloquear() {
    if (!Bloqueo.activo()) return;
    if (dlg.open) dlg.close();
    Bloqueo.pedir({ alOlvidar: olvidoPin });
  }

  /** PIN olvidado o demasiados fallos: se quita el PIN y hay que volver a entrar con la contraseña de Microsoft. */
  function olvidoPin(forzado) {
    const conMicrosoft = Storage.almacen === 'onedrive' && Auth.configurado() && Auth.disponible();
    if (!conMicrosoft) {
      if (forzado) return;
      alert('En este dispositivo los datos no están en OneDrive, así que no se puede quitar el PIN con la cuenta Microsoft. Si lo has olvidado, borra los datos de este sitio en la configuración del navegador.');
      return;
    }
    if (!forzado && !confirm('Para quitar el PIN hay que cerrar la sesión de Microsoft en este dispositivo y volver a entrar escribiendo la contraseña de tu cuenta. ¿Continuar?')) return;
    if (forzado) alert('Se ha fallado el PIN demasiadas veces. Se cierra la sesión de Microsoft en este dispositivo: para volver a entrar hace falta la contraseña de la cuenta.');
    Bloqueo.quitar();
    Auth.salir();
    localStorage.removeItem('auth:habia');
    Auth.entrar('login');
  }

  function htmlBloqueo() {
    if (!Bloqueo.disponible()) return '<p class="ayuda">El bloqueo con PIN solo está disponible abriendo la aplicación desde su dirección web.</p>';
    const opcMin = [1, 5, 15, 30, 60].map(n => `<option value="${n}" ${n === Bloqueo.minutos ? 'selected' : ''}>${n} minuto${n > 1 ? 's' : ''}</option>`).join('');
    if (!Bloqueo.activo()) {
      return `<p>No hay PIN en este dispositivo.</p>
        <p class="ayuda">Con un PIN, la aplicación lo pide al abrirla y tras unos minutos sin usarla. Es propio de cada dispositivo: tu pareja pone el suyo en los suyos.</p>
        <div class="fila-botones"><button type="button" class="btn" data-pin="activar">Poner PIN</button></div>`;
    }
    return `<p>El PIN está <b>activado</b> en este dispositivo. Se pide al abrir la aplicación y tras
        <select data-pin-min aria-label="Minutos sin usar">${opcMin}</select> sin usarla. También puedes bloquearla con el candado 🔒 de arriba.</p>
      <div class="fila-botones"><button type="button" class="btn sec" data-pin="cambiar">Cambiar PIN</button><button type="button" class="btn sec" data-pin="quitar">Quitar PIN</button></div>`;
  }

  function dlgPin(accion) {
    const campo = (name, etq) => `<label>${etq}<input type="password" name="${name}" inputmode="numeric" maxlength="12" autocomplete="off"></label>`;
    const titulo = { activar: 'Poner PIN', cambiar: 'Cambiar PIN', quitar: 'Quitar PIN' }[accion];
    abrirDialogo(`
      <h2>${titulo}</h2>
      ${accion !== 'activar' ? campo('actual', 'PIN actual') : ''}
      ${accion !== 'quitar' ? campo('nuevo', 'PIN nuevo (de 4 a 12 cifras)') + campo('repite', 'Repite el PIN nuevo') : ''}
      ${accion === 'activar' ? '<p class="ayuda" style="margin:0">Si lo olvidas, podrás quitarlo volviendo a entrar con la contraseña de tu cuenta Microsoft.</p>' : ''}
      <div class="acciones">
        <button type="button" class="btn sec" data-accion="cancelar">Cancelar</button>
        <button type="button" class="btn" data-accion="guardar">${accion === 'quitar' ? 'Quitar PIN' : 'Guardar'}</button>
      </div>`, {
      guardar: async d => {
        if (accion !== 'activar' && !(await Bloqueo.comprobar(d.actual))) { alert('El PIN actual no es correcto.'); return false; }
        if (accion === 'quitar') { Bloqueo.quitar(); estado('PIN quitado'); render(); return; }
        if (!Bloqueo.valido(d.nuevo)) { alert('El PIN tiene que tener entre 4 y 12 cifras, solo números.'); return false; }
        if (d.nuevo !== d.repite) { alert('Los dos PIN nuevos no coinciden.'); return false; }
        await Bloqueo.fijar(d.nuevo);
        estado(accion === 'activar' ? 'PIN activado' : 'PIN cambiado');
        render();
      }
    });
  }

  /** Lee catálogo y años del almacén activo y abre el último año usado. */
  async function cargarDatos() {
    try {
      S.catalogo = await Storage.leerCatalogo();
      S.anios = await Storage.aniosDisponibles();
    } catch (e) {
      if (e.name === 'SinSesion') return sesionCaducada();
      throw e;
    }
    if (!S.catalogo || !S.anios.length) {
      // Una carpeta de OneDrive vacía no se rellena con datos de prueba: se ofrece subir los de este navegador.
      if (Storage.enOneDrive()) return pantallaCarpetaVacia();
      const d = Demo.demo();
      S.catalogo = d.catalogo;
      await Storage.guardarCatalogo(d.catalogo);
      await Storage.guardarAnio(d.anio);
      S.anios = await Storage.aniosDisponibles();
      estado('Datos de prueba cargados');
    }
    const ultimo = Number(localStorage.getItem('ui:anio'));
    await abrirAnio(S.anios.includes(ultimo) ? ultimo : S.anios[S.anios.length - 1]);
    if (Storage.enOneDrive()) {
      estado(`OneDrive · ${OneDrive.carpeta.nombre}`);
      sessionStorage.removeItem('auth:auto');
    }
  }

  async function recargar() {
    const a = S.anio && S.anio.anio;
    S.catalogo = await Storage.leerCatalogo();
    S.anios = await Storage.aniosDisponibles();
    await abrirAnio(S.anios.includes(a) ? a : S.anios[S.anios.length - 1]);
  }

  // ---------- OneDrive ----------
  /** Prepara la conexión con OneDrive. Devuelve false si ha tenido que mostrar una pantalla (entrar, elegir carpeta). */
  async function prepararOneDrive() {
    if (!Auth.configurado() || !Auth.disponible()) {
      estado('OneDrive no está disponible aquí: se usan los datos de este navegador');
      return true;
    }
    try {
      if (await Auth.manejarRetorno()) { estado('Sesión iniciada'); localStorage.setItem('auth:habia', '1'); }
    } catch (e) {
      alert('No se ha podido iniciar sesión con Microsoft: ' + e.message);
    }
    if (!Auth.conectado()) { sesionCaducada(); return false; }
    if (!OneDrive.carpeta) { await pantallaCarpeta(); return false; }
    Storage.backend = OneDrive;
    estado('Cargando de OneDrive…');
    return true;
  }

  /** Muestra una pantalla propia (inicio de sesión, elegir carpeta…) en lugar de las pestañas. */
  function pantalla(html) {
    S.anio = S.real = null;
    document.body.classList.remove('vista-meses');
    $('#fab').style.visibility = 'hidden';
    $('#main').innerHTML = `<div class="panel pantalla">${html}</div>`;
  }

  /**
   * La sesión de Microsoft ha caducado (en las aplicaciones web dura como mucho un día).
   * La primera vez se vuelve a entrar sola: si la sesión de Microsoft sigue abierta, vuelve enseguida.
   */
  function sesionCaducada() {
    if (Auth.conectado() === false && !sessionStorage.getItem('auth:auto') && localStorage.getItem('auth:habia')) {
      sessionStorage.setItem('auth:auto', '1');
      Auth.entrar();
      return;
    }
    pantallaEntrar();
  }

  function pantallaEntrar() {
    pantalla(`<h2>Entrar con Microsoft</h2>
      <p>Los datos del presupuesto están en OneDrive. Entra con tu cuenta Microsoft para verlos y editarlos.</p>
      <div class="fila-botones">
        <button type="button" class="btn" data-od="entrar">Entrar con Microsoft</button>
        <button type="button" class="btn sec" data-od="cambiar-cuenta">Entrar con otra cuenta</button>
        <button type="button" class="btn sec" data-od="local">Usar los datos de este navegador</button>
      </div>`);
  }

  async function pantallaCarpeta() {
    let quien = '';
    try { const yo = await OneDrive.yo(); quien = yo.displayName || yo.userPrincipalName || ''; } catch (e) {
      if (e.name === 'SinSesion') return sesionCaducada();
    }
    pantalla(`<h2>¿Dónde están los datos?</h2>
      <p>${quien ? `Has entrado como <b>${esc(quien)}</b>. ` : ''}Elige la carpeta de OneDrive en la que se guarda el presupuesto.</p>
      <h3>Es mi OneDrive</h3>
      <p class="ayuda">Usa la carpeta <b>${esc(CONFIG.carpetaPorDefecto)}</b> de tu OneDrive. Si no existe, se crea.</p>
      <div class="fila-botones"><button type="button" class="btn" data-od="propia">Usar «${esc(CONFIG.carpetaPorDefecto)}» en mi OneDrive</button></div>
      <h3>Me la han compartido</h3>
      <p class="ayuda">Pega el enlace de la carpeta que te han compartido (el que llega por correo o el que se copia en OneDrive con «Compartir»).</p>
      <label class="campo">Enlace de la carpeta<input id="odEnlace" placeholder="https://1drv.ms/…" autocomplete="off"></label>
      <div class="fila-botones"><button type="button" class="btn" data-od="compartida">Usar la carpeta compartida</button></div>
      <hr>
      <div class="fila-botones">
        <button type="button" class="btn sec" data-od="cambiar-cuenta">Entrar con otra cuenta</button>
        <button type="button" class="btn sec" data-od="local">Cancelar y usar los datos de este navegador</button>
      </div>`);
  }

  async function pantallaCarpetaVacia() {
    const locales = (await Storage.Local.listar()).filter(f => /^anio-\d{4}\.json$/.test(f)).map(f => f.slice(5, 9));
    const hayCatalogo = !!(await Storage.Local.leer('catalogo.json'));
    pantalla(`<h2>La carpeta «${esc(OneDrive.carpeta.nombre)}» está vacía</h2>
      ${hayCatalogo && locales.length
        ? `<p>En este navegador hay datos de <b>${locales.join(', ')}</b>. ¿Quieres subirlos a OneDrive? A partir de ahora se trabajará siempre con los de OneDrive.</p>
           <p class="ayuda">Comprueba antes que son tus datos de verdad y no los de prueba.</p>
           <div class="fila-botones"><button type="button" class="btn" data-od="subir">Subir los datos de este navegador</button>`
        : `<p>En este navegador no hay datos que subir. Abre la aplicación en el ordenador donde tienes tus datos y súbelos desde allí, o elige otra carpeta.</p><div class="fila-botones">`}
        <button type="button" class="btn sec" data-od="carpeta">Elegir otra carpeta</button>
        <button type="button" class="btn sec" data-od="local">Cancelar y usar los datos de este navegador</button>
      </div>`);
  }

  /** Acciones de los botones de OneDrive (data-od). */
  async function accionOneDrive(acc) {
    const recargarPagina = () => { location.href = location.pathname; };
    try {
      if (acc === 'entrar') return Auth.entrar();
      if (acc === 'cambiar-cuenta') { Auth.salir(); OneDrive.carpeta = null; return Auth.entrar(true); }
      if (acc === 'conectar') {
        if (!confirm('Los datos pasarán a guardarse en OneDrive. Vas a ir a la página de Microsoft para entrar con tu cuenta. ¿Continuar?')) return;
        Storage.almacen = 'onedrive';
        return Auth.conectado() ? recargarPagina() : Auth.entrar(true);
      }
      if (acc === 'empezar') { Storage.almacen = 'onedrive'; return Auth.entrar(true); }
      if (acc === 'local') { Storage.almacen = 'local'; localStorage.setItem('local:elegido', '1'); return recargarPagina(); }
      if (acc === 'carpeta') { OneDrive.carpeta = null; return recargarPagina(); }
      if (acc === 'desconectar') {
        if (!confirm('Se cerrará la sesión de Microsoft en este dispositivo y verás los datos guardados en este navegador, que pueden no estar al día. Los datos de OneDrive no se tocan. ¿Continuar?')) return;
        Auth.salir(); OneDrive.carpeta = null; localStorage.removeItem('auth:habia'); Storage.almacen = 'local'; localStorage.setItem('local:elegido', '1');
        return recargarPagina();
      }
      if (acc === 'propia' || acc === 'compartida') {
        if (acc === 'propia') await OneDrive.usarCarpetaPropia(CONFIG.carpetaPorDefecto);
        else {
          const enlace = ($('#odEnlace') || {}).value || '';
          if (!/^https?:\/\//.test(enlace.trim())) { alert('Pega el enlace completo de la carpeta (empieza por https://).'); return; }
          await OneDrive.usarCarpetaCompartida(enlace);
        }
        Storage.backend = OneDrive;
        estado('Cargando de OneDrive…');
        return cargarDatos();
      }
      if (acc === 'subir') {
        const archivos = await Storage.Local.listar();
        estado('Subiendo a OneDrive…');
        for (const f of archivos) await OneDrive.escribir(f, await Storage.Local.leer(f));
        estado('Datos subidos a OneDrive');
        return cargarDatos();
      }
    } catch (e) {
      if (e.name === 'SinSesion') return sesionCaducada();
      alert(e.message);
    }
  }

  /** Una copia al día de cada archivo en la subcarpeta "copias" de OneDrive. */
  async function copiaDiaria() {
    const hoy = new Date().toISOString().slice(0, 10);
    const clave = 'od:copia:' + OneDrive.carpeta.itemId;
    if (localStorage.getItem(clave) === hoy) return;
    try {
      await OneDrive.guardarCopia(`${hoy}-catalogo.json`, S.catalogo);
      await OneDrive.guardarCopia(`${hoy}-anio-${S.anio.anio}.json`, S.anio);
      localStorage.setItem(clave, hoy);
    } catch { /* la copia no es imprescindible: se intentará en el siguiente guardado */ }
  }

  /** Al volver a la aplicación (otra pestaña, el móvil desbloqueado…), trae los cambios hechos desde otro dispositivo. */
  async function comprobarCambios() {
    if (document.visibilityState !== 'visible' || !Storage.enOneDrive() || !S.anio) return;
    try {
      await guardando;
      if (await OneDrive.hayCambios(['catalogo.json', `anio-${S.anio.anio}.json`])) {
        await recargar();
        estado('Actualizado con los cambios de OneDrive');
      }
    } catch (e) {
      if (e.name === 'SinSesion') sesionCaducada();
    }
  }

  async function abrirAnio(a) {
    S.anio = S.real = await Storage.leerAnio(a);
    normalizarAnio(S.anio);
    mesDia = null;
    // Año anterior: para comprobar que el punto de partida coincide con su 31 de diciembre.
    S.anterior = null;
    if (S.anios.includes(a - 1)) {
      try { S.anterior = await Storage.leerAnio(a - 1); if (S.anterior) normalizarAnio(S.anterior); } catch { S.anterior = null; }
    }
    S.irAlInicio = true;
    localStorage.setItem('ui:anio', a);
    render();
  }

  function normalizarAnio(a) {
    a.saldosIniciales = a.saldosIniciales || {};
    a.huchasIniciales = a.huchasIniciales || {};
    a.conceptos = a.conceptos || [];
    a.ingresos = a.ingresos || [];
    a.valores = a.valores || {};
    a.ingresosValores = a.ingresosValores || {};
    a.extras = a.extras || [];
    a.transferencias = a.transferencias || [];
    a.cargosIniciales = a.cargosIniciales || {};
    a.historialAvisos = a.historialAvisos || [];
    a.movimientosBanco = a.movimientosBanco || [];
    a.cargosTarjeta = a.cargosTarjeta || {};
    a.extras.forEach(x => { x.fecha = Calc.fechaExtra(x, a); x.mes = Number(x.fecha.slice(5, 7)); });
  }

  let guardando = Promise.resolve();
  /** Vista Simulación de la pestaña Meses: se edita una copia y los cambios no tocan los datos reales. */
  const enSim = () => S.vista === 'simulacion' && S.tab === 'meses';
  const simul = (tipo, id, m) => S.anio !== S.real && Calc.simulado(S.real, tipo, id, m);

  /** Pasa los cambios hechos en la copia simulada a anio.simulacion; el resto de campos (avisos…) sí son reales. */
  function recogerSimulacion() {
    if (!S.real || S.anio === S.real) return;
    Object.keys(S.anio).forEach(k => { if (!Calc.CAMPOS_SIM.includes(k)) S.real[k] = S.anio[k]; });
    const d = Calc.diferenciasSimulacion(S.anio, S.real);
    if (Object.keys(d).length) S.real.simulacion = d; else delete S.real.simulacion;
  }

  function guardar() {
    recogerSimulacion();
    const real = S.real;
    guardando = guardando.then(async () => {
      if (Storage.enOneDrive()) estado('Guardando en OneDrive…');
      await Storage.guardarCatalogo(S.catalogo);
      await Storage.guardarAnio(real);
      const h = new Date();
      estado(`Guardado ${String(h.getHours()).padStart(2, '0')}:${String(h.getMinutes()).padStart(2, '0')} · ${Storage.backend.nombre}`);
      if (Storage.enOneDrive()) await copiaDiaria();
    }).catch(async e => {
      if (e.name === 'Conflicto') {
        // Otra persona (u otro dispositivo) ha guardado antes: no se pisa su cambio.
        alert('Los datos se han cambiado desde otro dispositivo mientras trabajabas. Se cargan los datos actuales de OneDrive: repite tu último cambio, por favor.');
        await recargar().catch(() => {});
      } else if (e.name === 'SinSesion') {
        alert('La sesión con Microsoft ha caducado y el último cambio no se ha guardado. Vuelve a entrar y repítelo.');
        pantallaEntrar();
      } else {
        estado('Error al guardar');
        alert('No se ha podido guardar: ' + e.message);
      }
    });
    render();
  }

  // ---------- Render general ----------
  function render() {
    $('#btnBloquear').hidden = !Bloqueo.activo();
    if (!S.real) return; // se está mostrando una pantalla de OneDrive
    S.anio = enSim() ? Calc.aplicarSimulacion(S.real) : S.real;
    document.body.classList.toggle('en-sim', enSim());
    if (S.mes < ini()) S.mes = ini();
    S.calc = calcularAnio(S.catalogo, S.anio, { simulacion: S.vista === 'simulacion' });
    const sel = $('#selAnio');
    sel.innerHTML = S.anios.map(a => `<option ${a === S.anio.anio ? 'selected' : ''}>${a}</option>`).join('');
    document.querySelectorAll('[data-vista]').forEach(b => b.classList.toggle('activo', b.dataset.vista === S.vista));
    document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('activo', b.dataset.tab === S.tab));
    $('#fab').style.visibility = S.tab === 'meses' ? 'visible' : 'hidden';
    const main = $('#main');
    const scroll = main.querySelector('.panel-inf');
    const pos = scroll ? [scroll.scrollLeft, scroll.scrollTop] : null;
    document.body.classList.toggle('vista-meses', S.tab === 'meses');
    main.innerHTML = ({
      meses: htmlMeses, conceptos: htmlConceptos, ingresos: htmlIngresos, extras: htmlExtras, banco: htmlBanco, ajustes: htmlAjustes
    })[S.tab]();
    quitarMesesFuera(main);
    const inf = main.querySelector('.panel-inf');
    const sup = main.querySelector('.panel-sup');
    if (inf && sup && inf.querySelector('.lista-diario')) {
      if (pos && !S.irAlInicio && S.vistaPrevia === S.vista) inf.scrollTop = pos[1];
      else {
        const fila = inf.querySelector(`[data-mes-diario="${new Date().getMonth() + 1}"]`);
        if (fila && String(new Date().getFullYear()) === String(S.anio.anio)) inf.scrollTop = fila.offsetTop - (inf.querySelector('thead') || {}).offsetHeight || 0;
      }
      S.irAlInicio = false;
    } else if (inf && sup) {
      // El panel de arriba se desplaza en horizontal a la vez que el de abajo.
      inf.addEventListener('scroll', () => { sup.scrollLeft = inf.scrollLeft; }, { passive: true });
      if (pos && !S.irAlInicio) { inf.scrollLeft = pos[0]; inf.scrollTop = pos[1]; }
      S.irAlInicio = false;
      sup.scrollLeft = inf.scrollLeft;
    }
    S.vistaPrevia = S.vista;
    actualizarTraspaso();
  }

  // Cuentas que tienen algo que mostrar este año.
  function cuentasActivas() {
    const ids = S.catalogo.cuentas.map(c => c.id).filter(id => {
      const t = S.calc.porCuenta[id];
      return t.ingresoMedio || t.gastos.some(Boolean) || (S.vista !== 'presupuesto' && ((Number(S.anio.saldosIniciales[id]) || 0) || t.salidas.some(Boolean) || t.traspasos.some(Boolean)));
    });
    const sa = S.calc.porCuenta[''];
    if (sa.gastos.some(Boolean) || sa.salidas.some(Boolean)) ids.push('');
    return ids;
  }

  function filasResumen(id) {
    const t = id === null ? S.calc.total : S.calc.porCuenta[id];
    if (S.vista === 'presupuesto') {
      return [
        ['Ingresos (media)', Array(12).fill(t.ingresoMedio), false],
        ['Gastos', t.gastos, false],
        ['Diferencia', t.diferencia, true]
      ];
    }
    return [
      ...(t.reservado && t.reservado.some(Boolean) ? [['🐷 Apartado en huchas', t.reservado, false]] : []),
      ['Entradas', t.ingresosReal, false],
      [S.vista === 'simulacion' ? 'Pagos previstos' : 'Pagos realizados', t.salidas, false],
      [S.vista === 'simulacion' ? 'Saldo previsto' : 'Saldo libre', t.saldoLibre, true]
    ];
  }

  /**
   * Avisos del año. Cada uno tiene una clave (qué avisa) y una firma (con qué cifras). Si el usuario lo descarta,
   * no vuelve a salir mientras la firma sea la misma; si las cifras cambian, vuelve a avisar.
   */
  let avisosActuales = [];
  const avisoDescartado = (clave, firma) => S.anio.historialAvisos.some(h => h.estado === 'descartado' && h.clave === clave && h.firma === firma);
  const textoPlano = html => { const d = document.createElement('div'); d.innerHTML = html; return d.textContent.replace(/\s+/g, ' ').trim(); };

  /** Diferencias entre el 31/12 del año anterior y el punto de partida de este año. */
  function comprobarArrastre() {
    if (!S.anterior) return null;
    const guardado = S.anio.arrastre && S.anio.arrastre.modo;
    const modos = guardado ? [guardado] : ['real', 'estimado'];
    let mejor = null;
    modos.forEach(m => {
      const difs = Calc.diferenciasArrastre(S.catalogo, S.anterior, S.anio, m === 'estimado');
      if (!mejor || difs.length < mejor.difs.length) mejor = { modo: m, difs };
    });
    if (!mejor.difs.length) return null;
    mejor.firma = mejor.modo + '|' + mejor.difs.map(d => d.clave + '=' + d.debe).join(';');
    return mejor;
  }

  function textoArrastre(ar) {
    const ant = S.anterior.anio;
    const nombreD = d => d.tipo === 'hucha' ? 'hucha de ' + ((S.anio.conceptos.find(c => c.id === d.id) || {}).nombre || d.id)
      : d.tipo === 'cargo' ? 'cargo de ' + nombreCuenta(d.id) + ' del ' + nombreInicio() : nombreCuenta(d.id);
    const lista = ar.difs.slice(0, 4).map(d => `<b>${esc(nombreD(d))}</b>: ${fmt(d.ahora)} → ${fmt(d.debe)}`).join(' · ') + (ar.difs.length > 4 ? ` · y ${ar.difs.length - 4} más` : '');
    return `El punto de partida de ${S.anio.anio} no coincide con el 31 de diciembre de ${ant} (${ar.modo === 'estimado' ? 'estimado' : 'con lo pagado'}) — ${lista}`;
  }

  function htmlAvisos() {
    const av = [];
    const ar = comprobarArrastre();
    if (ar && !avisoDescartado('arrastre', ar.firma)) {
      av.push({ clave: 'arrastre', firma: ar.firma, clase: 'azul', html: '↻ ' + textoArrastre(ar),
        botones: `<button type="button" class="btn" data-actualizar-arrastre>Actualizar con los de ${S.anterior.anio}</button>` });
    }
    S.calc.pendientes.forEach(c => {
      av.push({ clave: 'pendiente:' + c.id, firma: [!!c.pendiente, c.notas || '', c.cuentaId || ''].join('|'), clase: '',
        html: `⚠ <b>${esc(c.nombre)}</b>: ${c.pendiente ? 'pendiente de datos' : 'sin cuenta asignada'}${c.notas ? ' — ' + esc(c.notas) : ''}.` });
    });
    const rojos = [];
    cuentasActivas().forEach(id => {
      const t = S.calc.porCuenta[id];
      const serie = S.vista === 'presupuesto' ? t.diferencia : t.saldoLibre;
      const meses = serie.map((v, i) => v < 0 && !fuera(i) ? MESES_CORTOS[i] : null).filter(Boolean);
      if (meses.length && id !== '' && !Calc.esTarjeta(cuenta(id))) rojos.push(`<b>${esc(nombreCuenta(id))}</b>: ${meses.join(', ')}`);
    });
    if (rojos.length) {
      av.push({ clave: 'rojo:' + S.vista, firma: rojos.join('|'), clase: 'rojo',
        html: `${S.vista === 'presupuesto' ? 'Gastos por encima de los ingresos' : S.vista === 'simulacion' ? 'Simulación: saldo negativo' : 'Saldo libre negativo'} — ${rojos.join(' · ')}` });
    }
    avisosActuales = av.filter(a => a.clave === 'arrastre' || !avisoDescartado(a.clave, a.firma));
    return avisosActuales.length ? `<div class="avisos">${avisosActuales.map((a, i) => `<div class="aviso ${a.clase}"><span class="aviso-texto">${a.html}</span><span class="aviso-botones">${a.botones || ''}<button type="button" class="btn sec" data-descartar-aviso="${i}" title="Si está bien así, no volverá a salir mientras las cifras no cambien. Se puede reactivar en Ajustes → Avisos.">No volver a avisar</button></span></div>`).join('')}</div>` : '';
  }

  function descartarAviso(i) {
    const a = avisosActuales[i];
    if (!a) return;
    if (!confirm('Este aviso no volverá a salir mientras las cifras no cambien. Podrás reactivarlo en Ajustes → Avisos. ¿Continuar?')) return;
    S.anio.historialAvisos.push({ id: nuevoId('a'), clave: a.clave, firma: a.firma, texto: textoPlano(a.html), estado: 'descartado', fecha: new Date().toISOString() });
    guardar();
  }

  // ---------- Avisos pasados (Ajustes) ----------
  function htmlHistorialAvisos() {
    const h = S.anio.historialAvisos.slice().reverse();
    if (!h.length) return '<p class="ayuda">Aún no hay avisos descartados ni actualizaciones de saldos.</p>';
    const fecha = f => f ? fmtFecha(f.slice(0, 10)) : '';
    const estado = x => x.estado === 'descartado' ? 'Descartado' : x.estado === 'reactivado' ? `Reactivado el ${fecha(x.reactivado)}` : 'Saldos actualizados';
    const filas = h.map(x => `<tr><td>${fecha(x.fecha)}</td><td>${esc(x.texto)}</td><td>${estado(x)}</td><td>${x.estado === 'descartado' ? `<button type="button" class="btn sec" data-reactivar-aviso="${x.id}">Volver a avisar</button>` : ''}</td></tr>`).join('');
    return `<p class="ayuda">Avisos que se marcaron como «No volver a avisar» y actualizaciones de los saldos de partida. Si descartaste uno por error, pulsa «Volver a avisar». Un aviso descartado vuelve a salir solo si cambian sus cifras.</p>
      <table class="lista"><thead><tr><th>Fecha</th><th>Aviso</th><th>Estado</th><th></th></tr></thead><tbody>${filas}</tbody></table>`;
  }

  function reactivarAviso(id) {
    const x = S.anio.historialAvisos.find(h => h.id === id);
    if (!x) return;
    x.estado = 'reactivado';
    x.reactivado = new Date().toISOString();
    guardar();
  }

  // ---------- Pestaña Meses ----------
  // Mes cuya fecha se muestra en la columna Día y por la que se ordena (por defecto, el mes actual).
  let mesDia = null;
  function mesDiaActual() {
    if (mesDia && mesDia >= ini()) return mesDia;
    const h = new Date(), y = h.getFullYear();
    return S.anio.anio === y ? Math.max(ini(), h.getMonth() + 1) : S.anio.anio < y ? 12 : ini();
  }
  const fechaDelMes = (m, d) => `${S.anio.anio}-${String(m).padStart(2, '0')}-${String(Math.min(Number(d) || 1, new Date(S.anio.anio, m, 0).getDate())).padStart(2, '0')}`;
  const ddmm = iso => iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) : '';
  /** Fecha del gasto en el mes m: la real si ya se ha pagado según el banco (la más antigua); si no, la prevista. Sin pago ese mes, ninguna. */
  function fechaConcepto(c, m) {
    const r = S.calc && S.calc.conceptos[c.id] ? S.calc.conceptos[c.id].meses[m - 1] : null;
    const pagos = (r && r.pagos) || [];
    if (pagos.length) return { fecha: pagos.map(p => p.fecha).sort()[0], real: true };
    // Sin pago ese mes (p. ej. un trimestral fuera de su mes), no hay fecha.
    if (!r || !(r.salida || r.pendiente)) return { fecha: null, real: false };
    return { fecha: c.dia ? fechaDelMes(m, c.dia) : null, real: false };
  }
  /** Fecha del ingreso en el mes m: la del banco si ya se ha cobrado desde el extracto; si no, la prevista. */
  function fechaIngreso(g, m) {
    const e = ((S.anio.ingresosValores[g.id] || {})[m]) || {};
    const movs = (e.movs || []).map(id => (S.anio.movimientosBanco.find(x => x.id === id) || {}).fecha).filter(Boolean).sort();
    return movs.length ? { fecha: movs[0], real: true } : { fecha: fechaDelMes(m, g.dia), real: false };
  }
  /** Clave de orden: la fecha del mes m o, sin mes, el día de cargo. Sin fecha, al final. */
  const claveOrden = (c, m) => m ? fechaConcepto(c, m).fecha : (c.dia ? String(c.dia).padStart(2, '0') : null);
  const compararFecha = (m, signo = 1) => (a, b) => {
    const fa = claveOrden(a, m), fb = claveOrden(b, m);
    if (!fa || !fb) return (!fa) - (!fb) || a.nombre.localeCompare(b.nombre);
    return signo * fa.localeCompare(fb) || a.nombre.localeCompare(b.nombre);
  };

  function gruposConceptos(m) {
    const orden = S.catalogo.partidas;
    const grupos = new Map();
    const lista = [...S.anio.conceptos].sort(compararFecha(m));
    lista.forEach(c => {
      const p = c.partida || 'Sin partida';
      if (!grupos.has(p)) grupos.set(p, []);
      grupos.get(p).push(c);
    });
    return [...grupos.entries()].sort((a, b) => {
      const ia = orden.indexOf(a[0]), ib = orden.indexOf(b[0]);
      return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
    });
  }

  // Orden por día de cargo: '' = agrupado por partida; 'asc' / 'desc' = todos los gastos juntos por día.
  let ordenDia = localStorage.getItem('ui:ordenDia') || '';
  function alternarOrden() {
    ordenDia = ({ '': 'asc', asc: 'desc', desc: '' })[ordenDia];
    localStorage.setItem('ui:ordenDia', ordenDia);
    render();
  }
  /** Conceptos ordenados por la fecha del mes m (sin mes, por día de cargo); los que no tienen fecha van al final. */
  function conceptosPorDia(m) {
    return [...S.anio.conceptos].sort(compararFecha(m, ordenDia === 'desc' ? -1 : 1));
  }
  // Filtros (tipo Excel, varios valores a la vez; lista vacía = todos):
  //   cuentas: ids de cuenta ('__sin' = sin asignar) · frecs: frecuencias ('NM' = no mensuales con hucha)
  //   estados: 'extracto' (real, del extracto), 'mano' (real, a mano), 'calculado' (se muestra «Estimado»: lo calcula la app), 'previsto' (se muestra «Fijado»: importe escrito, aún sin pagar)
  const ESTADOS = [['extracto', 'Real (de extracto)'], ['mano', 'Real (a mano)'], ['calculado', 'Estimado'], ['previsto', 'Fijado']];
  /** Nombre que se ve de un estado (la clave interna no se muestra nunca). */
  const nombreEstado = k => (ESTADOS.find(([v]) => v === k) || [k, k])[1];
  const NINGUNO = '__ninguno'; // se han desmarcado todas las casillas: no pasa nada
  const F = (() => {
    let g = {};
    try { g = JSON.parse(localStorage.getItem('ui:filtros2') || '{}'); } catch { g = {}; }
    const l = v => Array.isArray(v) ? v : [];
    return { cuentas: l(g.cuentas), frecs: l(g.frecs), estados: l(g.estados), tipos: l(g.tipos) };
  })();
  const hayFiltros = () => !!(F.cuentas.length || F.frecs.length || F.estados.length || (enDiario() && F.tipos.length));
  const enDiario = () => S.tab === 'meses' && S.vista !== 'presupuesto';
  function guardarFiltros() {
    localStorage.setItem('ui:filtros2', JSON.stringify(F));
    render();
  }
  const en = (lista, v) => !lista.length || lista.includes(v);
  const pasaCuenta = id => en(F.cuentas, cuenta(id) ? id : '__sin');
  const pasaFrec = c => !F.frecs.length || F.frecs.includes(c.frecuencia) || (F.frecs.includes('NM') && ['T', 'C', 'S', 'A'].includes(c.frecuencia));
  const esReal = e => !!e && e.real !== undefined && e.real !== null && e.real !== '';
  const esPagado = e => esReal(e) && !!e.pagado;
  const esConocido = e => esReal(e) && !e.pagado;
  /** Estado de un importe de un concepto en un mes, para el filtro. */
  const estadoValor = e => esPagado(e) ? (e.banco ? 'extracto' : 'mano') : esConocido(e) ? 'previsto' : 'calculado';
  const mesesValidos = m => m ? [m] : Array.from({ length: 12 }, (_, i) => i + 1).filter(x => x >= ini());
  function pasaConcepto(c, m) {
    if (!pasaCuenta(c.cuentaId) || !pasaFrec(c)) return false;
    if (!F.estados.length) return true;
    const v = S.anio.valores[c.id] || {};
    return mesesValidos(m).some(mm => F.estados.includes(estadoValor(v[mm])));
  }
  // Los extras no tienen frecuencia: con el filtro de frecuencia se ocultan.
  const estadoExtra = x => x.pagado ? 'pagado' : x.real ? 'conocido' : 'previsto';
  const nombreEstadoExtra = x => ({ previsto: 'Estimado', conocido: 'Fijado', pagado: 'Pagado' })[estadoExtra(x)];
  const estadoFiltroExtra = x => x.pagado ? (x.banco ? 'extracto' : 'mano') : x.real ? 'previsto' : 'calculado';
  const pasaExtra = x => pasaCuenta(x.cuentaId) && !F.frecs.length && en(F.estados, estadoFiltroExtra(x));
  function estadoIngreso(ing, m) {
    const e = (S.anio.ingresosValores[ing.id] || {})[m] || {};
    const r = calcularIngreso(ing, S.anio, m);
    return r.cobrado ? (e.banco ? 'extracto' : 'mano') : esReal(e) ? 'previsto' : 'calculado';
  }
  const pasaIngreso = (ing, m) => pasaCuenta(ing.cuentaId) && !F.frecs.length &&
    (!F.estados.length || mesesValidos(m).some(mm => F.estados.includes(estadoIngreso(ing, mm))));
  const estadoTraspaso = t => Calc.traspasoHecho(t) ? (t.banco ? 'extracto' : 'mano') : 'previsto';
  /** Estado de un movimiento del diario (Tesorería y Simulación). */
  function estadoMov(mv) {
    if (mv.pagado) return mv.banco ? 'extracto' : 'mano';
    const r = mv.ref || {};
    if (r.tipo === 'concepto') return !/\(falta\)$/.test(mv.nombre) && esReal((S.anio.valores[r.id] || {})[r.mes]) ? 'previsto' : 'calculado';
    if (r.tipo === 'ingreso') return esReal((S.anio.ingresosValores[r.id] || {})[r.mes]) ? 'previsto' : 'calculado';
    if (r.tipo === 'extra') { const x = S.anio.extras.find(y => y.id === r.id); return x && x.real ? 'previsto' : 'calculado'; }
    if (r.tipo === 'traspaso') return 'previsto';
    return 'calculado'; // cargos de tarjeta aún no hechos
  }

  /** Grupos a mostrar: por partida, o uno solo ordenado por fecha. Aplica los filtros (m = mes, en el móvil) y ordena por la fecha de mOrden. */
  function gruposVista(m, mOrden = m) {
    const g = ordenDia ? [['Gastos por fecha', conceptosPorDia(mOrden), 'g:__pordia']] : gruposConceptos(mOrden).map(([p, l]) => [p, l, 'g:' + p]);
    return g.map(([p, l, k]) => [p, l.filter(c => pasaConcepto(c, m)), k]).filter(([, l]) => l.length);
  }

  // Desplegable de filtro abierto: se vuelve a abrir tras redibujar.
  let filtroAbierto = null;
  /** Desplegable con casillas, como el filtro de Excel. */
  function multiFiltro(clave, titulo, opciones) {
    const sel = F[clave], todos = !sel.length;
    const marcado = v => todos || sel.includes(v);
    const nombres = opciones.filter(([v]) => sel.includes(v)).map(([, t]) => t);
    const resumen = todos ? 'Todos' : !nombres.length ? 'Ninguno' : nombres.length <= 2 ? nombres.join(', ') : `${nombres.length} seleccionados`;
    return `<details class="multi ${todos ? '' : 'activo'}" data-multi-filtro="${clave}" ${filtroAbierto === clave ? 'open' : ''}>
      <summary title="${esc(titulo)}: ${esc(resumen)}"><span class="multi-tit">${esc(titulo)}:</span> ${esc(resumen)}</summary>
      <div class="multi-menu">
        <label class="multi-todo"><input type="checkbox" data-multi="${clave}" value="__todo" ${todos ? 'checked' : ''}> (Seleccionar todo)</label>
        ${opciones.map(([v, t]) => `<label><input type="checkbox" data-multi="${clave}" value="${esc(v)}" ${marcado(v) ? 'checked' : ''}> ${esc(t)}</label>`).join('')}
      </div></details>`;
  }
  /** Marca o desmarca una casilla de un filtro. */
  function cambiarMulti(clave, valor, marcado) {
    const opciones = opcionesFiltro()[clave].map(([v]) => v);
    if (valor === '__todo') F[clave] = marcado ? [] : [NINGUNO];
    else {
      let sel = F[clave].length ? F[clave].filter(v => v !== NINGUNO) : opciones.slice();
      sel = marcado ? sel.concat([valor]) : sel.filter(v => v !== valor);
      sel = opciones.filter(v => sel.includes(v));
      F[clave] = sel.length === opciones.length ? [] : sel.length ? sel : [NINGUNO];
    }
    filtroAbierto = clave;
    guardarFiltros();
  }
  function opcionesFiltro() {
    return {
      cuentas: S.catalogo.cuentas.map(c => [c.id, c.nombre]).concat([['__sin', 'Sin asignar']]),
      frecs: [['NM', 'No mensuales (con hucha)']].concat(Object.entries(FRECUENCIAS).map(([k, f]) => [k, f.nombre])),
      estados: ESTADOS,
      tipos: [['pagos', 'Pagos y cobros'], ['hucha', 'Apartado en hucha']]
    };
  }

  /** Barra de filtros. */
  function htmlFiltros(m) {
    const o = opcionesFiltro();
    const diario = S.tab === 'meses' && S.vista !== 'presupuesto';
    const cuantos = diario ? `${filasDiario().filter(mv => !m || Number(mv.fecha.slice(5, 7)) === m).length} movimientos` : `${S.anio.conceptos.filter(c => pasaConcepto(c, m)).length} de ${S.anio.conceptos.length} conceptos`;
    return `<div class="filtros ${hayFiltros() ? 'activos' : ''}"><span class="etq-filtro">Filtrar:</span>
      ${multiFiltro('cuentas', 'Bancos', o.cuentas)}
      ${multiFiltro('frecs', 'Frecuencias', o.frecs)}
      ${multiFiltro('estados', 'Estado', o.estados)}
      ${diario ? multiFiltro('tipos', 'Tipo', o.tipos) : ''}
      ${hayFiltros() ? `<span class="cuantos-filtro">${cuantos}</span><button type="button" class="btn sec" data-quitar-filtros>Quitar filtros</button>` : ''}</div>`;
  }
  const thDia = (cl = '', conMes = false) => `<th class="ordenable ${cl}" data-ordenar-dia title="Pulsa para ordenar por fecha (orden actual: ${
    ordenDia === 'asc' ? 'de la más antigua a la más reciente' : ordenDia === 'desc' ? 'de la más reciente a la más antigua' : 'por partida y, dentro de cada una, por fecha'})${conMes ? '. En el desplegable eliges de qué mes es la fecha: la real si ya se ha pagado, la prevista si no' : ''}">${conMes ? 'Fecha' : 'Día'} ${ordenDia === 'asc' ? '▲' : ordenDia === 'desc' ? '▼' : '⇅'}${
    conMes ? ` <select data-mes-dia aria-label="Mes de la fecha">${MESES_CORTOS.map((n, i) => i + 1 < ini() ? '' : `<option value="${i + 1}" ${i + 1 === mesDiaActual() ? 'selected' : ''}>${n}</option>`).join('')}</select>` : ''}</th>`;

  function tituloCelda(c, r, m) {
    const partes = [`${c.nombre} · ${MESES[m - 1]}`];
    if (r.pausa) partes.push('En pausa');
    if (conHucha(c)) {
      if (r.esPago) {
        partes.push(`Pago: ${fmt(r.pago)} €`);
        if (c.frecuencia === 'MH') partes.push(`Cuota fija del mes: ${fmt(r.aportacion)} €`);
        else partes.push(`Cubierto con lo ya apartado: ${fmt(r.cubierto)} €`);
        partes.push(`Falta por cubrir: ${fmt(r.faltante)} €`);
      } else {
        partes.push(`Aportación a la hucha: ${fmt(r.aportacion)} €`);
      }
      partes.push(`Hucha tras el mes: ${fmt(r.hucha)} €`);
    }
    if (r.banco) {
      partes.push('Pagado según el banco:');
      (r.pagos || []).forEach(p => partes.push(`  ${fmtFecha(p.fecha)} · ${nombreCuenta(p.cuentaId)} · ${fmt(p.importe)} €`));
      if (r.pendiente) partes.push(`Falta hasta lo previsto: ${fmt(r.pendiente)} € (cuenta mientras no acabe el mes)`);
    } else if (r.manual) partes.push(r.pagado ? 'Pagado (cuenta en Tesorería)' : 'Importe fijado, aún sin pagar');
    return partes.join('\n');
  }

  /** Pagado en parte: el verde ocupa la parte pagada de lo previsto. */
  const estiloParcial = r => r.pendiente ? ` style="--pct:${Math.round(100 * (r.pagadoImporte || 0) / ((r.pagadoImporte || 0) + r.pendiente))}%"` : '';

  function claseCelda(c, r, valor, m) {
    const cl = ['num', 'celda'];
    if (m && simul('valores', c.id, m)) cl.push('sim');
    if (r.esPago && ['T', 'C', 'S', 'A'].includes(c.frecuencia)) cl.push('pago');
    if (r.manual && valor !== 0) cl.push(r.pagado ? 'pagado' : 'manual');
    if (r.pendiente) cl.push('parcial');
    if (r.pausa) cl.push('pausa');
    return cl.join(' ');
  }

  const ETQ_SIM = '<span class="etq sim" title="Cambiado solo en la Simulación">simulado</span>';

  function htmlMeses() {
    return htmlAvisos() + htmlAvisoSim() + htmlEscritorio() + htmlMovil();
  }

  /** En la Simulación: cuántos datos se han cambiado y botón para volver a los reales. */
  function htmlAvisoSim() {
    if (!enSim()) return '';
    const n = Calc.cambiosSimulacion(S.real);
    return `<div class="avisos"><div class="aviso sim"><span class="aviso-texto">${n ? `Simulación: ${n} ${n === 1 ? 'dato cambiado' : 'datos cambiados'} solo aquí (marcados en morado). No afectan a Presupuesto ni a Tesorería.` : 'Simulación: puedes cambiar importes, ingresos, extras y traspasos para probar. No afecta a Presupuesto ni a Tesorería.'}</span><span class="aviso-botones">${n ? '<button type="button" class="btn sec" data-quitar-simulacion>Volver todo al dato real</button>' : ''}</span></div></div>`;
  }

  // Mismas anchuras de columna en los dos paneles para que los meses queden alineados.
  const COLS = `<colgroup><col style="width:230px"><col style="width:120px"><col style="width:118px"><col style="width:125px"><col style="width:100px"><col style="width:100px">${'<col style="width:86px">'.repeat(12)}<col style="width:108px"></colgroup>`;

  // Secciones plegadas; se recuerdan entre visitas.
  const plegado = new Set(JSON.parse(localStorage.getItem('ui:plegado') || '[]'));
  const estaPlegado = k => plegado.has(k);
  function alternarPlegado(k) {
    if (plegado.has(k)) plegado.delete(k); else plegado.add(k);
    localStorage.setItem('ui:plegado', JSON.stringify([...plegado]));
    render();
  }
  const flecha = k => `<span class="flecha" aria-hidden="true">${estaPlegado(k) ? '▸' : '▾'}</span>`;

  /** Cabecera de un grupo de la tabla, con el subtotal de cada mes. Se pliega al pulsarla. */
  function filaGrupo(clave, etiqueta, serie, n) {
    const tot = serie.reduce((a, b) => a + b, 0);
    return `<tr class="grupo" data-plegar="${esc(clave)}" title="Pulsa para ${estaPlegado(clave) ? 'desplegar' : 'plegar'}"><td class="col-concepto">${flecha(clave)}${esc(etiqueta)} <span class="cuantos">${n}</span></td><td></td><td></td><td></td><td></td><td></td>${
      serie.map(v => `<td class="num">${fmtCelda(Calc.r2(v))}</td>`).join('')}<td class="num">${fmt(Calc.r2(tot))}</td></tr>`;
  }

  /** Panel superior: un resumen por banco, como las filas 1 a 4 del Excel. */
  function htmlResumenBancos() {
    const ids = estaPlegado('bancos') ? [] : cuentasActivas();
    const tituloSup = t => `<th class="col-concepto izq plegable" data-plegar="bancos" title="Pulsa para plegar o desplegar">${flecha('bancos')}${t}</th>`;
    const T = S.calc.total;
    const sum = a => a.reduce((x, y) => x + y, 0);
    const meses = MESES_CORTOS.map((m, i) => `<th class="${fuera(i) ? 'fuera' : ''}">${m}</th>`).join('');
    const punto = id => `<span class="punto" style="background:${colorCuenta(id)}"></span>`;

    if (S.vista === 'presupuesto') {
      const cab = `<thead><tr>${tituloSup('Gastos por banco')}<th></th><th></th><th>Ingresos</th><th>Previsto</th><th>Diferencia</th>${meses}<th>Total año</th></tr></thead>`;
      const filas = ids.map(id => {
        const t = S.calc.porCuenta[id];
        const dif = Calc.r2(t.ingresoMedio - t.previsto);
        const celdas = t.gastos.map((g, i) => fuera(i) ? '<td></td>' : `<td class="num ${id !== '' && g > t.ingresoMedio ? 'rojo' : ''}">${fmt(g)}</td>`).join('');
        return `<tr><td class="col-concepto">${punto(id)}<b>${esc(nombreCuenta(id))}</b></td><td></td><td></td><td class="num">${fmt(t.ingresoMedio)}</td><td class="num">${fmt(t.previsto)}</td><td class="num ${dif < 0 ? 'neg' : ''}">${fmt(dif)}</td>${celdas}<td class="num">${fmt(sum(t.gastos))}</td></tr>`;
      });
      const difT = Calc.r2(T.ingresoMedio - T.previsto);
      filas.push(`<tr class="resumen total"><td class="col-concepto">Total gastos</td><td></td><td></td><td class="num">${fmt(T.ingresoMedio)}</td><td class="num">${fmt(T.previsto)}</td><td class="num ${difT < 0 ? 'neg' : ''}">${fmt(difT)}</td>${
        T.gastos.map((g, i) => fuera(i) ? '<td></td>' : `<td class="num">${fmt(g)}</td>`).join('')}<td class="num">${fmt(sum(T.gastos))}</td></tr>`);
      filas.push(`<tr class="resumen total"><td class="col-concepto">Diferencia con ingresos</td><td></td><td></td><td></td><td></td><td></td>${
        T.diferencia.map((d, i) => fuera(i) ? '<td></td>' : `<td class="num ${d < 0 ? 'rojo' : ''}">${fmt(d)}</td>`).join('')}<td class="num ${sum(T.diferencia) < 0 ? 'neg' : ''}">${fmt(sum(T.diferencia))}</td></tr>`);
      return cab + `<tbody>${filas.join('')}</tbody>`;
    }

    // Tesorería y simulación (mismo formato)
    const sim = S.vista === 'simulacion';
    const cab = `<thead><tr>${tituloSup(sim ? 'Saldo previsto por banco' : 'Saldo libre por banco')}<th></th><th></th><th>Saldo ${ini() > 1 ? '1 ' + MESES_CORTOS[ini() - 1].toLowerCase() : '1 ene'}</th><th></th><th></th>${meses}<th>Fin de año</th></tr></thead>`;
    const filas = ids.filter(id => id !== '').map(id => {
      const t = S.calc.porCuenta[id];
      const tarjeta = Calc.esTarjeta(cuenta(id)); // en una tarjeta el saldo negativo es lo que se debe: no es un aviso
      return `<tr><td class="col-concepto">${punto(id)}<b>${esc(nombreCuenta(id))}</b>${tarjeta ? ' <span class="etq">debe</span>' : ''}</td><td></td><td></td><td class="num">${fmt(Number(S.anio.saldosIniciales[id]) || 0)}</td><td></td><td></td>${
        t.saldoLibre.map((v, i) => fuera(i) ? '<td></td>' : `<td class="num ${v < 0 && !tarjeta ? 'rojo' : !tarjeta && v < t.reservado[i] - 0.005 ? 'ambar' : ''}" ${t.reservado[i] ? `title="Apartado en huchas: ${fmt(t.reservado[i])} €"` : ''}>${fmt(v)}</td>`).join('')}<td class="num ${t.saldoLibre[11] < 0 && !tarjeta ? 'neg' : ''}">${fmt(t.saldoLibre[11])}</td></tr>`;
    });
    // Lo apartado en huchas en cada banco: no es un gasto, pero tiene que seguir en la cuenta hasta el pago.
    ids.filter(id => id !== '' && S.calc.porCuenta[id].reservado.some(Boolean)).forEach(id => {
      const t = S.calc.porCuenta[id];
      filas.push(`<tr class="fila-hucha"><td class="col-concepto">🐷 Apartado en huchas · ${esc(nombreCuenta(id))}</td><td></td><td></td><td class="num">${fmt(Calc.r2(S.catalogo.cuentas.length && Calc.movimientosHucha(S.catalogo, S.anio).iniciales[id] || 0))}</td><td></td><td></td>${
        t.reservado.map((v, i) => fuera(i) ? '<td></td>' : `<td class="num">${fmt(v)}</td>`).join('')}<td class="num">${fmt(t.reservado[11])}</td></tr>`);
    });
    [['Entradas', T.ingresosReal, false, false], [sim ? 'Pagos previstos' : 'Pagos realizados', T.salidas, false, false], [sim ? 'Saldo previsto total' : 'Saldo libre total', T.saldoLibre, true, true]].forEach(([etq, serie, esSaldo, alerta]) => {
      const fin = esSaldo ? serie[11] : sum(serie);
      filas.push(`<tr class="resumen total"><td class="col-concepto">${etq}</td><td></td><td></td><td></td><td></td><td></td>${
        serie.map((v, i) => fuera(i) ? '<td></td>' : `<td class="num ${alerta && v < 0 ? 'rojo' : ''}">${fmt(v)}</td>`).join('')}<td class="num">${fmt(fin)}</td></tr>`);
    });
    return cab + `<tbody>${filas.join('')}</tbody>`;
  }

  /** Columna Importe: lo que se guarda cada mes; el importe de cada pago va en la información emergente. */
  function htmlImporteMensual(c) {
    if (!conHucha(c) || c.frecuencia === 'MH') return `<td class="num">${fmt(c.importe)}</td>`;
    const titulo = `Se guardan ${fmt(Calc.importeMensual(c))} € al mes para un pago de ${fmt(c.importe)} € en ${MESES[(c.mesPago || 1) - 1].toLowerCase()}` +
      `${c.frecuencia !== 'A' ? ' (y cada ' + FRECUENCIAS[c.frecuencia].periodo + ' meses)' : ''}.` +
      ' El primer año puede guardarse algo más hasta el primer pago, porque la hucha empieza vacía.';
    return `<td class="num" title="${esc(titulo)}">${fmt(Calc.importeMensual(c))}</td>`;
  }

  /**
   * Movimientos del diario (Tesorería y Simulación) que pasan los filtros. Cada uno lleva la foto de los saldos
   * de todas las cuentas justo después: real (solo lo ocurrido) y est (lo ocurrido y lo previsto).
   */
  function filasDiario() {
    const sim = S.vista === 'simulacion';
    const conc = Object.fromEntries(S.anio.conceptos.map(c => [c.id, c]));
    const real = {}, est = {}, res = {};
    const h = Calc.movimientosHucha(S.catalogo, S.anio);
    S.catalogo.cuentas.forEach(c => { real[c.id] = est[c.id] = Number(S.anio.saldosIniciales[c.id]) || 0; res[c.id] = h.iniciales[c.id] || 0; });
    // Lo apartado en huchas va en el mismo orden de fecha (detrás de los movimientos de ese día), pero no cambia el saldo:
    // solo lleva la cuenta de lo que tiene que seguir en el banco (res).
    const todos = Calc.diario(S.catalogo, S.anio, { simulacion: sim, conPrevistos: !sim }).concat(h.filas)
      .sort((x, y) => x.fecha.localeCompare(y.fecha) || (x.hucha ? 1 : 0) - (y.hucha ? 1 : 0));
    // Los saldos se calculan con todos los movimientos, y después se filtra.
    return todos.map(mv => {
      if (mv.hucha) res[mv.cuentaId] = Calc.r2((res[mv.cuentaId] || 0) + mv.importe);
      else { real[mv.cuentaId] = mv.saldoReal; est[mv.cuentaId] = mv.saldoEstimado; }
      return Object.assign({ real: Object.assign({}, real), est: Object.assign({}, est), res: Object.assign({}, res) }, mv);
    }).filter(mv => {
      if (!pasaCuenta(mv.cuentaId) || !en(F.tipos, mv.hucha ? 'hucha' : 'pagos')) return false;
      if (!mv.hucha && !en(F.estados, estadoMov(mv))) return false; // lo apartado no es un pago: no tiene estado
      const r = mv.ref || {};
      if (r.tipo === 'concepto' || r.tipo === 'hucha') return !conc[r.id] || pasaFrec(conc[r.id]);
      return !F.frecs.length; // extras, ingresos, traspasos y cargos no tienen frecuencia
    });
  }
  /** Cuentas con columna de saldo en el diario: las que tienen saldo o movimientos (con el filtro de cuenta, solo esa). */
  function cuentasDiario(filas) {
    return S.catalogo.cuentas.filter(c => pasaCuenta(c.id) && (Number(S.anio.saldosIniciales[c.id]) || filas.some(mv => mv.cuentaId === c.id)));
  }
  /** Atributos para abrir el diálogo del dato de un movimiento, y si está cambiado en la simulación. */
  function refDiario(mv) {
    const r = mv.ref || {};
    if (r.tipo === 'concepto' || r.tipo === 'hucha') return [`data-concepto="${r.id}" data-mes="${r.mes}"`, simul('valores', r.id, r.mes) || simul('conceptos', r.id)];
    if (r.tipo === 'ingreso') return [`data-ingreso="${r.id}" data-mes="${r.mes}"`, simul('ingresosValores', r.id, r.mes) || simul('ingresos', r.id)];
    if (r.tipo === 'extra') return [`data-editar-extra="${r.id}"`, simul('extras', r.id)];
    if (r.tipo === 'traspaso') return [`data-editar-traspaso="${r.id}"`, simul('transferencias', r.id)];
    return ['', false];
  }
  const cuentaDiario = mv => mv.ref && mv.ref.tipo === 'traspaso'
    ? `${esc(nombreCuenta(mv.origen))} → ${esc(nombreCuenta(mv.destino))}`
    : `<span class="punto" style="background:${colorCuenta(mv.cuentaId)}"></span>${esc(nombreCuenta(mv.cuentaId))}`;
  /** Fecha del pago de una fila de hucha: dd/mm, y el año si es del siguiente. */
  const fechaVence = mv => ddmm(mv.vence) + (mv.vence.slice(0, 4) !== String(S.anio.anio) ? '/' + mv.vence.slice(2, 4) : '');
  const nombreDiario = mv => mv.ref && mv.ref.tipo === 'traspaso' ? (mv.nota || 'Traspaso') : mv.nombre;
  // En una tarjeta, el saldo negativo es lo que se debe: no es un aviso.
  const saldoNeg = (mv, v = mv.saldo, id = mv.cuentaId) => v < 0 && !Calc.esTarjeta(cuenta(id));

  /**
   * Tesorería y Simulación: todos los movimientos en orden de fecha y, en columnas, el saldo de cada banco
   * justo después. Tesorería: saldos reales y estimados; Simulación: los simulados.
   */
  function htmlDiario() {
    const sim = S.vista === 'simulacion';
    const filas = filasDiario();
    const cs = cuentasDiario(filas);
    // Una columna por banco con el saldo tras cada movimiento: lo ocurrido y lo previsto, en orden de fecha.
    const grupos = [['est', sim ? 'Saldo simulado' : 'Saldo estimado (lo ocurrido + lo previsto)']];
    const nCols = 5 + cs.length * grupos.length;
    const celdaSaldo = (mv, tipo, c, primera) => {
      const vacia = tipo === 'real' && !mv.pagado; // en lo previsto no ha cambiado nada real
      const v = mv[tipo][c.id];
      const propia = c.id === mv.cuentaId || (mv.ref && mv.ref.tipo === 'traspaso' && (c.id === mv.origen || c.id === mv.destino));
      const ap = (mv.res || {})[c.id] || 0;
      const ambar = !vacia && !saldoNeg(mv, v, c.id) && !Calc.esTarjeta(c) && ap > 0 && v < ap - 0.005; // hay saldo, pero no llega a lo apartado
      return `<td class="num saldo ${primera ? 'ini-grupo' : ''} ${propia ? 'propia' : ''} ${!vacia && saldoNeg(mv, v, c.id) ? 'rojo' : ambar ? 'ambar' : ''}" title="${esc(c.nombre)}: saldo ${fmt(v)} € · apartado en huchas ${fmt(ap)} €${ambar ? ' · no llega a lo apartado' : ''}">${vacia ? '' : fmt(v)}</td>`;
    };
    const html = [];
    let mesAct = 0;
    filas.forEach(mv => {
      const m = Number(mv.fecha.slice(5, 7));
      if (m !== mesAct) {
        mesAct = m;
        const delMes = filas.filter(x => !x.hucha && Number(x.fecha.slice(5, 7)) === m);
        const ent = Calc.r2(delMes.filter(x => x.importe > 0).reduce((t, x) => t + x.importe, 0));
        const sal = Calc.r2(delMes.filter(x => x.importe < 0).reduce((t, x) => t - x.importe, 0));
        html.push(`<tr class="grupo mes-diario" data-mes-diario="${m}"><td colspan="5">${MESES[m - 1]} ${S.anio.anio}<span class="tot-mes">Entradas ${fmt(ent)} € · Salidas ${fmt(sal)} €</span></td><td colspan="${nCols - 5}"></td></tr>`);
      }
      const [attrs, esSim] = refDiario(mv);
      const prev = mv.hucha ? '<span class="etq hucha">hucha</span>' : !mv.pagado ? `<span class="etq">${nombreEstado(estadoMov(mv))}</span>` : '';
      html.push(`<tr class="${attrs ? 'clic' : ''} ${esSim ? 'sim' : ''} ${mv.hucha ? 'fila-hucha' : mv.pagado ? '' : 'previsto'}" data-cuenta="${mv.cuentaId}" ${attrs}>
        <td class="num fecha ${mv.banco ? 'real' : ''}" title="${mv.hucha ? (mv.importe > 0 ? 'Fecha del pago para el que se aparta (se aparta en ' + MESES[mv.ref.mes - 1].toLowerCase() + ')' : 'Fecha del pago') : mv.banco ? 'Fecha real (banco)' : mv.pagado ? 'Hecho' : 'Fecha prevista'}">${mv.hucha ? fechaVence(mv) : ddmm(mv.fecha)}</td>
        <td class="col-concepto" title="${esc(nombreDiario(mv))}">${esc(nombreDiario(mv))}${esSim ? ETQ_SIM : ''}${prev}</td>
        <td class="partida" title="${esc(mv.partida || '')}">${esc(mv.partida || '')}</td>
        <td>${cuentaDiario(mv)}</td>
        ${mv.hucha ? `<td class="num importe-hucha" title="No cambia el saldo: es lo que ${mv.importe > 0 ? 'se aparta' : 'se usa de la hucha'}">🐷 ${mv.importe > 0 ? '+' : ''}${fmt(mv.importe)}</td>`
          : `<td class="num ${mv.importe > 0 ? 'entrada' : ''}">${mv.importe > 0 ? '+' : ''}${fmt(mv.importe)}</td>`}
        ${grupos.map(([tipo]) => cs.map((c, i) => celdaSaldo(mv, tipo, c, i === 0)).join('')).join('')}</tr>`);
    });
    const cabBanco = c => `<th class="num banco" title="${esc(c.nombre)}"><span class="punto" style="background:${colorCuenta(c.id)}"></span>${esc(c.nombre)}</th>`;
    return `<div class="escritorio diario">
      <div class="panel-sup"><table class="anual">${COLS}${htmlResumenBancos()}</table></div>
      ${htmlFiltros()}
      <div class="panel-inf"><table class="lista-diario" style="min-width:${560 + cs.length * grupos.length * 100}px"><colgroup><col style="width:64px"><col style="width:18%"><col style="width:10%"><col style="width:11%"><col style="width:100px">${'<col>'.repeat(cs.length * grupos.length)}</colgroup>
        <thead><tr class="cab1"><th class="num" rowspan="2">Fecha</th><th class="izq" rowspan="2">Concepto</th><th class="izq" rowspan="2">Partida</th><th class="izq" rowspan="2">Cuenta</th><th class="num" rowspan="2">Importe</th>${grupos.map(([, t]) => `<th class="grupo-saldo ini-grupo" colspan="${cs.length}">${t}</th>`).join('')}</tr>
        <tr class="cab2">${grupos.map(() => cs.map((c, i) => cabBanco(c).replace('class="num banco"', `class="num banco ${i === 0 ? 'ini-grupo' : ''}"`)).join('')).join('')}</tr></thead>
        <tbody>${html.join('') || `<tr><td colspan="${nCols}" class="vacio">No hay movimientos que cumplan los filtros.</td></tr>`}</tbody></table></div>
      <div class="leyenda"><span class="l-rojo">Descubierto (saldo negativo)</span><span class="l-ambar">No llega a lo apartado en huchas</span>
      <span>${sim ? 'Simulación: todos los movimientos, hechos y previstos, en orden de fecha (los previstos en cursiva), y el saldo de cada banco justo después. Pulsa uno para cambiarlo: queda solo en la simulación (marcado en morado).' : 'Tesorería: lo ocurrido (gastos pagados, ingresos cobrados, traspasos hechos y cargos de tarjeta del extracto) y lo previsto (en cursiva), en orden de fecha, con el saldo de cada banco justo después (lo ocurrido y lo previsto, en orden de fecha, para ver cómo evoluciona). El resumen de arriba es solo lo ocurrido. La fecha en verde es la real del banco. Pulsa un movimiento para cambiar su importe o su fecha (son cambios reales: también se ven en Presupuesto).'} En negrita, el banco que mueve cada movimiento. 🐷 Lo apartado en huchas no cambia el saldo, pero ese dinero tiene que seguir en el banco hasta el pago: si el saldo no llega, sale en ámbar.</span></div>
    </div>`;
  }

  function htmlEscritorio() {
    const pres = S.vista === 'presupuesto', sim = S.vista === 'simulacion';
    if (!pres) return htmlDiario();
    const cab = `<tr><th class="col-concepto izq plegable" data-plegar="conceptos" title="Pulsa para plegar o desplegar">${flecha('conceptos')}Conceptos</th><th class="izq">Partida</th>${thDia('')}<th class="izq">Cuenta</th><th class="izq">Frec.</th><th>Importe</th>${MESES_CORTOS.map((m, i) => `<th class="${fuera(i) ? 'fuera' : ''}">${m}</th>`).join('')}<th>Total año</th></tr>`;
    const filas = [];
    // Añade un grupo: cabecera con el subtotal de cada mes y, si está desplegado, sus filas.
    const grupo = (clave, etiqueta, serie, filasGrupo) => {
      filas.push(filaGrupo(clave, etiqueta, serie, filasGrupo.length));
      if (!estaPlegado(clave)) filas.push(...filasGrupo);
    };

    // Ingresos
    const ingresos = S.anio.ingresos.filter(g => pasaIngreso(g));
    if (ingresos.length) {
      const serie = Array(12).fill(0);
      const fs = ingresos.map(ing => {
        let tot = 0;
        const celdas = [];
        for (let m = 1; m <= 12; m++) {
          if (m < ini()) { celdas.push('<td></td>'); continue; }
          const r = calcularIngreso(ing, S.anio, m);
          const vale = S.vista !== 'tesoreria' || r.cobrado; // en Tesorería solo cuenta lo cobrado
          tot += vale ? r.valor : 0;
          serie[m - 1] += vale ? r.valor : 0;
          celdas.push(`<td class="num celda ${r.cobrado && r.valor ? 'pagado' : r.manual ? 'manual' : ''} ${simul('ingresosValores', ing.id, m) ? 'sim' : ''}" data-ingreso="${ing.id}" data-mes="${m}" title="${r.cobrado ? 'Cobrado' : 'Aún no cobrado'}">${vale ? fmtCelda(r.valor) : ''}</td>`);
        }
        return `<tr><td class="col-concepto">${esc(ing.nombre)}${simul('ingresos', ing.id) ? ETQ_SIM : ''}</td><td class="partida">Ingresos</td><td class="num fecha" title="Día de cobro">${ing.dia || ''}</td><td><span class="punto" style="background:${colorCuenta(ing.cuentaId)}"></span>${esc(nombreCuenta(ing.cuentaId))}</td><td></td><td class="num">${fmt(ing.importe)}</td>${celdas.join('')}<td class="num">${fmt(tot)}</td></tr>`;
      });
      grupo('g:__ingresos', 'Ingresos', serie, fs);
    }

    // Gastos por partida (o todos juntos, si se ordena por día)
    gruposVista().forEach(([partida, lista, clave]) => {
      const serie = Array(12).fill(0);
      const fs = lista.map(c => {
        const res = S.calc.conceptos[c.id];
        let tot = 0;
        const celdas = res.meses.map((r, i) => {
          if (r.fuera) return '<td></td>';
          // Tesorería: solo lo que ya se ha pagado. Simulación: todo lo que toca pagar ese mes.
          const v = pres ? r.mostrado : sim ? r.salida : r.pagadoImporte;
          const cuenta = pres ? r.coste : v;
          tot += cuenta;
          serie[i] += cuenta;
          return `<td class="${claseCelda(c, r, v, i + 1)}"${estiloParcial(r)} data-concepto="${c.id}" data-mes="${i + 1}" title="${esc(tituloCelda(c, r, i + 1))}">${r.pausa ? 'pausa' : fmtCelda(v)}</td>`;
        }).join('');
        const etiquetas = (simul('conceptos', c.id) || simul('huchasIniciales', c.id) ? ETQ_SIM : '') + (c.pendiente ? '<span class="etq pend">pendiente</span>' : '') + (conHucha(c) ? `<span class="etq" title="Hucha a final de año">🐷 ${fmt(res.huchaFinal)}</span>` : '');
        return `<tr><td class="col-concepto"><a href="#" data-editar-concepto="${c.id}">${esc(c.nombre)}</a>${etiquetas}</td><td class="partida" title="${esc(c.partida || '')}">${esc(c.partida || '')}</td><td class="num fecha" title="Día de cargo">${c.dia || ''}</td><td><span class="punto" style="background:${colorCuenta(c.cuentaId)}"></span>${esc(nombreCuenta(c.cuentaId))}</td><td title="${esc(FRECUENCIAS[c.frecuencia].nombre)}">${c.frecuencia}${['T', 'C', 'S', 'A'].includes(c.frecuencia) ? ' · ' + MESES_CORTOS[(c.mesPago || 1) - 1] : ''}</td>${htmlImporteMensual(c)}${celdas}<td class="num">${fmt(tot)}</td></tr>`;
      });
      grupo(clave, partida, serie, fs);
    });

    // Extras
    const extras = extrasAnio().filter(x => pasaExtra(x));
    if (extras.length) {
      const serie = Array(12).fill(0);
      const fs = extras.map(x => {
        const mx = mesX(x);
        const cuenta = pres || sim || x.pagado; // en Tesorería solo cuentan los pagados
        if (cuenta) serie[mx - 1] += Number(x.importe) || 0;
        const cl = x.pagado ? 'pagado' : x.real ? 'manual' : '';
        const celdas = MESES.map((_, i) => `<td class="num ${i + 1 === mx ? cl : ''}" ${i + 1 === mx ? `title="${esc(x.nombre)} · ${fmtFecha(fechaX(x))} · ${nombreEstadoExtra(x)}"` : ''}>${i + 1 === mx && cuenta ? fmt(x.importe) : ''}</td>`).join('');
        return `<tr class="clic" data-editar-extra="${x.id}"><td class="col-concepto"><a href="#" data-editar-extra="${x.id}">${esc(x.nombre)}</a>${simul('extras', x.id) ? ETQ_SIM : ''}${x.real ? '' : '<span class="etq">estimado</span>'}</td><td class="partida">${esc(x.partida || '')}</td><td class="num fecha">${fmtFecha(fechaX(x))}</td><td><span class="punto" style="background:${colorCuenta(x.cuentaId)}"></span>${esc(nombreCuenta(x.cuentaId))}</td><td></td><td></td>${celdas}<td class="num">${cuenta ? fmt(x.importe) : ''}</td></tr>`;
      });
      grupo('g:__extras', 'Extras puntuales', serie, fs);
    }

    // Traspasos entre cuentas: no son gasto, mueven dinero de una cuenta a otra. En Presupuesto se ven todos (y se marcan como hechos).
    const traspasos = Calc.traspasosDelAnio(S.anio).filter(t => (pasaCuenta(t.origen) || pasaCuenta(t.destino)) && en(F.estados, estadoTraspaso(t))).sort((a, b) => a.fecha.localeCompare(b.fecha));
    if (traspasos.length && !F.frecs.length) {
      const serie = Array(12).fill(0);
      const fs = traspasos.map(t => {
        const mt = Number(t.fecha.slice(5, 7));
        const hecho = Calc.traspasoHecho(t), vale = pres || sim || hecho; // en Tesorería solo los hechos
        if (vale) serie[mt - 1] += Number(t.importe) || 0;
        const celdas = MESES.map((_, i) => `<td class="num traspaso ${i + 1 === mt && hecho ? 'pagado' : ''}">${i + 1 === mt && vale ? fmt(t.importe) : ''}</td>`).join('');
        return `<tr class="clic" data-editar-traspaso="${t.id}"><td class="col-concepto"><a href="#" data-editar-traspaso="${t.id}">${esc(t.nota || 'Traspaso')}</a>${simul('transferencias', t.id) ? ETQ_SIM : ''}${hecho ? '' : '<span class="etq">pendiente</span>'}</td><td class="partida">Traspaso</td><td class="num fecha">${fmtFecha(t.fecha)}</td><td>${esc(nombreCuenta(t.origen))} → ${esc(nombreCuenta(t.destino))}</td><td></td><td></td>${celdas}<td class="num">${fmt(t.importe)}</td></tr>`;
      });
      grupo('g:__traspasos', 'Traspasos entre cuentas', serie, fs);
    }

    // Cargos de las tarjetas en la cuenta que las paga (se calculan solos).
    const cargos = pres ? [] : S.catalogo.cuentas.filter(Calc.esTarjeta).filter(cu => pasaCuenta(cu.id) || pasaCuenta(cu.pagaDesde))
      .flatMap(cu => Calc.cargosTarjeta(S.catalogo, S.anio, cu.id, sim).map(l => Object.assign({ cu }, l)));
    if (cargos.length && !F.frecs.length && en(F.estados, 'calculado')) {
      const serie = Array(12).fill(0);
      const fs = cargos.map(l => {
        const vale = sim || l.realizado; // en Tesorería solo los cargos que ya ha hecho el banco
        if (vale) serie[l.mes - 1] += l.importe;
        const celdas = MESES.map((_, i) => `<td class="num traspaso ${i + 1 === l.mes && l.realizado ? 'pagado' : ''}">${i + 1 === l.mes && vale ? fmt(l.importe) : ''}</td>`).join('');
        return `<tr title="${l.realizado ? 'Cargo hecho según el extracto del banco' : 'Se calcula solo: lo comprado con la tarjeta hasta el día de corte del mes anterior. Cuenta en Tesorería cuando aparece en el extracto.'}"><td class="col-concepto">Cargo ${esc(l.cu.nombre)}${l.realizado ? '' : '<span class="etq">pendiente</span>'}</td><td class="partida">Tarjeta</td><td class="num fecha">${fmtFecha(l.fecha)}</td><td>${esc(nombreCuenta(l.origen))} → ${esc(l.cu.nombre)}</td><td></td><td></td>${celdas}<td class="num">${fmt(l.importe)}</td></tr>`;
      });
      grupo('g:__cargos', 'Cargos de tarjeta', serie, fs);
    }

    const conceptosPlegados = estaPlegado('conceptos');
    return `<div class="escritorio">
      <div class="panel-sup"><table class="anual">${COLS}${htmlResumenBancos()}</table></div>
      ${htmlFiltros()}
      <div class="panel-inf ${conceptosPlegados ? 'plegado' : ''}"><table class="anual">${COLS}<thead>${cab}</thead><tbody>${conceptosPlegados ? '' : (filas.join('') || '<tr><td class="col-concepto vacio">Ningún gasto cumple los filtros.</td></tr>')}</tbody></table></div>
      <div class="leyenda"><span class="l-pago">Mes de pago</span><span class="l-manual">Fijado (aún sin pagar)</span><span class="l-pagado">Pagado</span><span class="l-pausa">En pausa</span><span class="l-rojo">Aviso: ${pres ? 'gasto mayor que ingreso' : 'saldo negativo'}</span>
      <span>${pres ? 'Presupuesto: el total de cada mes es la suma de lo que se ve en las celdas (en los meses de pago, el pago completo). Pasa el ratón por una celda para ver la hucha.' : sim ? 'Simulación: todos los pagos que tocan cada mes (los mensuales, los no mensuales en su mes de pago y los extras en su fecha), estén pagados o no. Saldo previsto = saldo a ' + nombreInicio() + ' + ingresos − pagos previstos. Lo que cambies aquí queda solo en la simulación (marcado en morado).' : 'Tesorería: solo lo que ya ha ocurrido: gastos pagados, ingresos cobrados, traspasos hechos y cargos de tarjeta que ya ha hecho el banco. Saldo libre = saldo a ' + nombreInicio() + ' + lo cobrado − lo pagado ± lo traspasado. Solo de consulta: los cambios se hacen en Presupuesto.'}</span></div>
    </div>`;
  }

  function htmlMovil() {
    const m = S.mes, i = m - 1, pres = S.vista === 'presupuesto', sim = S.vista === 'simulacion';
    const tarjetas = cuentasActivas().map(id => [id, nombreCuenta(id)]).concat([[null, 'Total']]).map(([id, nom]) => {
      const filas = filasResumen(id);
      const alerta = filas.find(f => f[2]);
      const rojo = alerta && alerta[1][i] < 0;
      return `<div class="tarjeta ${rojo ? 'rojo' : ''} ${id === null ? 'total' : ''}"><h3>${id !== null ? `<span class="punto" style="background:${colorCuenta(id)}"></span>` : ''}${esc(nom)}</h3><div class="filas">${
        filas.map(([etq, serie, al]) => `<span>${etq}</span><span class="v ${al && serie[i] < 0 ? 'neg' : ''}">${al ? '<b>' : ''}${fmt(serie[i])} €${al ? '</b>' : ''}</span>`).join('')}</div></div>`;
    }).join('');

    // Ingresos del mes: en Tesorería, solo los ya cobrados.
    const ingresos = S.anio.ingresos.filter(g => pasaIngreso(g, m)).map(ing => {
      const r = calcularIngreso(ing, S.anio, m);
      if (!r.valor || (!pres && !sim && !r.cobrado)) return '';
      const sub = [ing.dia ? 'día ' + ing.dia : '', nombreCuenta(ing.cuentaId), r.cobrado ? 'cobrado' : 'aún no cobrado'].filter(Boolean);
      return `<div class="item" data-ingreso="${ing.id}" data-mes="${m}"><div class="nom">${esc(ing.nombre)}${simul('ingresos', ing.id) ? ETQ_SIM : ''}<div class="sub">${esc(sub.join(' · '))}</div></div><div class="imp ${r.cobrado ? 'pagado' : r.manual ? 'manual' : ''} ${simul('ingresosValores', ing.id, m) ? 'sim' : ''}">${fmt(r.valor)} €</div></div>`;
    }).join('');

    const grupos = gruposVista(m).map(([partida, lista]) => {
      const items = lista.map(c => {
        const r = S.calc.conceptos[c.id].meses[i];
        const v = pres ? r.mostrado : sim ? r.salida : r.pagadoImporte;
        if (!pres && !v) return '';
        const sub = [nombreCuenta(c.cuentaId)];
        if (ordenDia) sub.unshift(c.partida || 'Sin partida'); // agrupado por día: la partida no sale en la cabecera
        if (c.dia) sub.unshift('día ' + c.dia);
        if (r.pausa) sub.push('en pausa');
        else if (conHucha(c) && !r.esPago) sub.push(`aparta para ${MESES_CORTOS[((c.mesPago || 1) - 1)]} · hucha ${fmt(r.hucha)} €`);
        else if (conHucha(c) && r.esPago && c.frecuencia !== 'MH') sub.push(`mes de pago · cubierto con la hucha ${fmt(r.cubierto)} €`);
        if (c.pendiente) sub.push('⚠ pendiente');
        return `<div class="item" data-concepto="${c.id}" data-mes="${m}"><div class="nom">${esc(c.nombre)}${simul('conceptos', c.id) ? ETQ_SIM : ''}<div class="sub">${esc(sub.join(' · '))}</div></div><div class="imp ${claseCelda(c, r, v, m).replace('num celda', '')}"${estiloParcial(r)}>${r.pausa ? '—' : fmt(v) + ' €'}</div></div>`;
      }).join('');
      return items ? `<div class="lista-grupo"><h4>${esc(partida)}</h4>${items}</div>` : '';
    }).join('');

    const extras = extrasAnio().filter(x => mesX(x) === m && pasaExtra(x) && (pres || sim || x.pagado)).map(x =>
      `<div class="item" data-editar-extra="${x.id}"><div class="nom">${esc(x.nombre)}${simul('extras', x.id) ? ETQ_SIM : ''}<div class="sub">${fmtFecha(fechaX(x))} · ${esc(nombreCuenta(x.cuentaId))}${x.real ? '' : ' · estimado'}</div></div><div class="imp ${x.pagado ? 'pagado' : x.real ? 'manual' : ''}">${fmt(x.importe)} €</div></div>`).join('');

    if (!pres) {
      const movs = filasDiario().filter(mv => Number(mv.fecha.slice(5, 7)) === m).map(mv => {
        const [attrs, esSim] = refDiario(mv);
        const sub = [mv.hucha ? (mv.importe > 0 ? 'para el pago del ' : 'pago del ') + fechaVence(mv) : ddmm(mv.fecha) + (mv.banco ? ' (banco)' : ''), mv.ref && mv.ref.tipo === 'traspaso' ? nombreCuenta(mv.origen) + ' → ' + nombreCuenta(mv.destino) : nombreCuenta(mv.cuentaId)];
        if (mv.hucha) sub.push('hucha: no cambia el saldo');
        else if (!mv.pagado) sub.push(nombreEstado(estadoMov(mv)).toLowerCase());
        return `<div class="item ${mv.hucha ? 'fila-hucha' : mv.pagado ? '' : 'previsto'}" ${attrs}><div class="nom">${esc(nombreDiario(mv))}${esSim ? ETQ_SIM : ''}<div class="sub">${esc(sub.join(' · '))}</div></div><div class="imp ${esSim ? 'sim' : ''}"><span class="${mv.hucha ? 'importe-hucha' : mv.importe > 0 ? 'entrada' : ''}">${mv.hucha ? '🐷 ' : ''}${mv.importe > 0 ? '+' : ''}${fmt(mv.importe)} €</span><div class="saldo-mov ${saldoNeg(mv, mv.saldoEstimado) ? 'neg' : ''}">${esc(nombreCuenta(mv.cuentaId))}: ${fmt(mv.saldoEstimado)} €</div></div></div>`;
      }).join('');
      return `<div class="movil">
      <div class="mes-nav"><button type="button" data-mes-nav="-1" aria-label="Mes anterior">‹</button><h2>${MESES[i]} ${S.anio.anio}</h2><button type="button" data-mes-nav="1" aria-label="Mes siguiente">›</button></div>
      <div class="tarjetas">${tarjetas}</div>
      ${htmlFiltros(m)}
      <div class="lista-grupo"><h4>Movimientos por fecha</h4>${movs || '<p class="ayuda" style="padding:8px">No hay movimientos este mes.</p>'}</div>
    </div>`;
    }

    return `<div class="movil">
      <div class="mes-nav"><button type="button" data-mes-nav="-1" aria-label="Mes anterior">‹</button><h2>${MESES[i]} ${S.anio.anio}</h2><button type="button" data-mes-nav="1" aria-label="Mes siguiente">›</button></div>
      <div class="tarjetas">${tarjetas}</div>
      ${htmlFiltros(m)}
      ${ingresos ? `<div class="lista-grupo"><h4>Ingresos</h4>${ingresos}</div>` : ''}
      ${extras ? `<div class="lista-grupo"><h4>Extras puntuales</h4>${extras}</div>` : ''}
      ${grupos}
    </div>`;
  }

  // ---------- Pestaña Conceptos ----------
  function htmlConceptos() {
    const filas = (ordenDia ? conceptosPorDia() : gruposConceptos().flatMap(([, lista]) => lista)).filter(c => pasaConcepto(c)).map(c => { // por día de cargo
      const f = FRECUENCIAS[c.frecuencia];
      const mensual = c.frecuencia === 'V' ? 0 : (Number(c.importe) || 0) / (f.periodo || 1);
      return `<tr class="clic" data-editar-concepto="${c.id}"><td>${esc(c.nombre)}${c.pendiente ? '<span class="etq pend">pendiente</span>' : ''}</td><td class="ocultar-movil">${esc(c.partida)}</td><td class="ocultar-movil"><span class="punto" style="background:${colorCuenta(c.cuentaId)}"></span>${esc(nombreCuenta(c.cuentaId))}</td><td>${esc(f.nombre)}</td><td class="ocultar-movil">${['T', 'C', 'S', 'A'].includes(c.frecuencia) ? MESES[(c.mesPago || 1) - 1] : ''}</td><td class="num ocultar-movil">${c.dia || ''}</td><td class="num">${fmt(c.importe)}</td><td class="num ocultar-movil">${fmt(mensual)}</td></tr>`;
    }).join('');
    return `<div class="panel"><h2>Conceptos de gasto ${S.anio.anio}</h2>
      <p class="ayuda">En los pagos no mensuales, el importe es lo que cuesta <b>cada pago</b>; la aplicación calcula cuánto apartar cada mes hasta el mes de pago. "Mensual variable (con hucha)" sirve para gastos como la luz: apartas una cuota fija y la factura real se cubre con lo ahorrado.</p>
      <div class="fila-botones" style="margin-bottom:10px"><button type="button" class="btn" data-nuevo-concepto>+ Nuevo concepto</button></div>
      ${htmlFiltros()}
      <table class="lista"><thead><tr><th>Concepto</th><th class="ocultar-movil">Partida</th><th class="ocultar-movil">Cuenta</th><th>Frecuencia</th><th class="ocultar-movil">Mes de pago</th>${thDia('num ocultar-movil')}<th class="num">Importe</th><th class="num ocultar-movil">≈ al mes</th></tr></thead><tbody>${filas}</tbody></table></div>`;
  }

  // ---------- Pestaña Ingresos ----------
  function htmlIngresos() {
    const filas = S.anio.ingresos.map(ing => `<tr class="clic" data-editar-ingreso="${ing.id}"><td>${esc(ing.nombre)}</td><td><span class="punto" style="background:${colorCuenta(ing.cuentaId)}"></span>${esc(nombreCuenta(ing.cuentaId))}</td><td class="num">${fmt(ing.importe)}</td><td class="ocultar-movil">${ing.meses.length === 12 ? 'Todos los meses' : ing.meses.map(m => MESES_CORTOS[m - 1]).join(', ')}</td><td class="num">${fmt((Number(ing.importe) || 0) * ing.meses.length / 12)}</td></tr>`).join('');
    return `<div class="panel"><h2>Ingresos ${S.anio.anio}</h2>
      <p class="ayuda">Indica en qué meses se cobra cada ingreso. El presupuesto usa la media mensual; la vista de tesorería, lo que entra de verdad cada mes (por ejemplo, las pagas extra en junio y diciembre).</p>
      <div class="fila-botones" style="margin-bottom:10px"><button type="button" class="btn" data-nuevo-ingreso>+ Nuevo ingreso</button></div>
      <table class="lista"><thead><tr><th>Ingreso</th><th>Cuenta</th><th class="num">Importe</th><th class="ocultar-movil">Meses</th><th class="num">Media/mes</th></tr></thead><tbody>${filas}</tbody></table></div>`;
  }

  // ---------- Pestaña Extras ----------
  function htmlExtras() {
    const lista = extrasAnio();
    const fuera = S.anio.extras.length - lista.length;
    const filas = lista.map(x => `<tr class="clic" data-editar-extra="${x.id}"><td>${esc(x.nombre)}</td><td class="ocultar-movil">${esc(x.partida || '')}</td><td>${fmtFecha(fechaX(x))}</td><td class="ocultar-movil"><span class="punto" style="background:${colorCuenta(x.cuentaId)}"></span>${esc(nombreCuenta(x.cuentaId))}</td><td>${({ previsto: 'Estimado', conocido: 'Fijado', pagado: 'Pagado' })[estadoExtra(x)]}</td><td class="num">${fmt(x.importe)}</td></tr>`).join('');
    return `<div class="panel"><h2>Extras puntuales ${S.anio.anio}</h2>
      <p class="ayuda">Gastos que ocurren una vez: un tratamiento, una amortización, la tarjeta de Navidad… Apúntalos como <b>estimados</b>, pásalos a <b>fijados</b> cuando sepas el importe exacto y a <b>pagados</b> cuando salgan del banco (solo los pagados cuentan en Tesorería). Cuentan en el mes de su fecha de pago. Solo se muestran los de ${S.anio.anio}, desde el 1 de enero.</p>${fuera ? `<p class="ayuda">Hay ${fuera} extra${fuera > 1 ? 's' : ''} con fecha fuera de ${S.anio.anio}; no se muestra${fuera > 1 ? 'n' : ''} ni cuenta${fuera > 1 ? 'n' : ''}.</p>` : ''}
      <div class="fila-botones" style="margin-bottom:10px"><button type="button" class="btn" data-nuevo-extra>+ Nuevo extra</button></div>
      <table class="lista"><thead><tr><th>Concepto</th><th class="ocultar-movil">Partida</th><th>Fecha de pago</th><th class="ocultar-movil">Cuenta</th><th>Estado</th><th class="num">Importe</th></tr></thead><tbody>${filas || '<tr><td colspan="6">No hay extras este año.</td></tr>'}</tbody></table></div>`;
  }

  // ---------- Pestaña Banco (importar extractos) ----------
  let archivoBanco = null; // { nombre, formato, movimientos } leído y aún sin importar
  let propuestas = {};

  const textoMov = m => m.texto + (m.detalle && m.detalle !== m.texto ? ' · ' + m.detalle : '');
  /** Nombre legible de un destino { tipo, id }. */
  function nombreDestino(d) {
    if (!d) return '';
    const c = (lista, id) => (lista || []).find(x => x.id === id) || {};
    switch (d.tipo) {
      case 'concepto': { const x = c(S.anio.conceptos, d.id); return `Gasto: ${x.nombre || '?'}${x.partida ? ' (' + x.partida + ')' : ''}`; }
      case 'extra': return 'Extra: ' + (c(S.anio.extras, d.id).nombre || '?');
      case 'ingreso': return 'Ingreso: ' + (c(S.anio.ingresos, d.id).nombre || '?');
      case 'traspaso': { const t = c(S.anio.transferencias, d.id); return `Traspaso: ${nombreCuenta(t.origen)} → ${nombreCuenta(t.destino)}${t.nota ? ' (' + t.nota + ')' : ''}`; }
      case 'cargo': return 'Cargo de ' + nombreCuenta(d.id);
      case 'ignorar': return 'Ignorado';
      case 'reparto': return 'Repartido: ' + (d.partes || []).map(p => nombreDestino(p).replace(/^[^:]+: /, '') + ' ' + fmt(p.importe)).join(' + ');
    }
    return '';
  }

  /** Opciones de destino para un movimiento. */
  function opcionesDestino(mov, sel) {
    const o = (v, t) => `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(t)}</option>`;
    const grupo = (t, l) => l.length ? `<optgroup label="${esc(t)}">${l.join('')}</optgroup>` : '';
    const conceptos = [...S.anio.conceptos].sort((a, b) => (a.partida || '').localeCompare(b.partida || '') || a.nombre.localeCompare(b.nombre))
      .map(c => o('concepto:' + c.id, `${c.partida} · ${c.nombre}${c.cuentaId && c.cuentaId !== mov.cuentaId ? ' (' + nombreCuenta(c.cuentaId) + ')' : ''}`));
    const extras = extrasAnio().filter(x => !x.banco).map(x => o('extra:' + x.id, `${x.nombre} · ${fmtFecha(fechaX(x))} · ${fmt(x.importe)}`));
    const ingresos = S.anio.ingresos.map(g => o('ingreso:' + g.id, g.nombre));
    const traspasos = Calc.traspasosDelAnio(S.anio).filter(t => t.origen === mov.cuentaId || t.destino === mov.cuentaId)
      .map(t => o('traspaso:' + t.id, `${fmtFecha(t.fecha)} ${nombreCuenta(t.origen)} → ${nombreCuenta(t.destino)} ${fmt(t.importe)}`));
    const cargos = S.catalogo.cuentas.filter(c => Calc.esTarjeta(c) && c.pagaDesde === mov.cuentaId).map(c => o('cargo:' + c.id, 'Cargo de ' + c.nombre));
    const prop = propuestas[mov.id];
    return o('', '— Elegir —') + (prop && prop.tipo === 'reparto' ? o('propuesta', (prop.motivo === 'revisar' ? 'Repartir como la última vez (revisar importes): ' : '') + nombreDestino(prop)) : '') +
      grupo('Gastos', conceptos) + grupo('Extras', extras) + grupo(mov.importe > 0 ? 'Ingresos' : 'Ingresos (devolución)', ingresos) +
      grupo('Traspasos apuntados', traspasos) + grupo('Tarjetas', cargos) +
      grupo('Otras opciones', [o('nuevo-extra', '+ Nuevo extra…'), o('nuevo-traspaso', '+ Nuevo traspaso entre cuentas…'), o('repartir', '÷ Repartir entre varios gastos…'), o('ignorar', 'Ignorar (no cuenta)')]);
  }
  const valorDestino = p => !p ? '' : p.tipo === 'reparto' ? 'propuesta' : p.tipo === 'ignorar' ? 'ignorar' : p.tipo + ':' + p.id;

  function htmlBanco() {
    const movs = S.anio.movimientosBanco;
    propuestas = Banco.proponerTodos(S.catalogo, S.anio);
    const pend = movs.filter(m => !m.asignado);
    const nProp = pend.filter(m => propuestas[m.id] && propuestas[m.id].motivo !== 'revisar').length;
    const cuentaDe = cu => `<span class="punto" style="background:${colorCuenta(cu)}"></span>${esc(nombreCuenta(cu))}`;

    // Importar
    let imp = `<div class="fila-botones"><label class="btn">Elegir extracto (.xls o .csv)<input type="file" accept=".xls,.csv,.txt" data-banco-archivo hidden></label></div>`;
    if (archivoBanco) {
      const ms = archivoBanco.movimientos;
      const fechas = ms.map(m => m.fecha).sort();
      const guardada = (S.catalogo.formatosBanco || {})[archivoBanco.formato.firma];
      const porDefecto = guardada || (archivoBanco.formato.tarjeta ? (S.catalogo.cuentas.find(Calc.esTarjeta) || {}).id : '') || '';
      imp = `<p><b>${esc(archivoBanco.nombre)}</b>: ${ms.length} movimientos${ms.length ? ` del ${fmtFecha(fechas[0])} al ${fmtFecha(fechas[fechas.length - 1])}` : ''}.</p>
        <div class="fila-botones"><label class="en-linea">¿De qué cuenta es? <select data-banco-cuenta>${opciones([['', '— Elegir —']].concat(S.catalogo.cuentas.map(c => [c.id, c.nombre])), porDefecto)}</select></label>
        <button type="button" class="btn" data-banco-importar>Importar</button><button type="button" class="btn sec" data-banco-cancelar>Cancelar</button></div>`;
    }

    const filaPend = m => {
      const p = propuestas[m.id];
      return `<div class="mov" data-mov="${m.id}">
        <div class="mov-cab"><span>${fmtFecha(m.fecha)}</span><span>${cuentaDe(m.cuentaId)}</span><span class="num ${m.importe < 0 ? '' : 'positivo'}">${fmt(m.importe)} €</span></div>
        <div class="mov-texto">${esc(textoMov(m))}</div>
        <div class="mov-acciones"><select data-destino="${m.id}" aria-label="Asignar a">${opcionesDestino(m, valorDestino(p))}</select>
          ${p ? `<span class="etq ${p.motivo === 'revisar' ? 'pend' : ''}">${p.motivo === 'regla' ? 'por regla' : p.motivo === 'revisar' ? 'revisar importes' : 'por importe'}</span>` : ''}
          ${p && p.motivo === 'regla' ? '' : `<label class="en-linea" title="La próxima vez, un movimiento con este texto se asignará igual"><input type="checkbox" data-recordar="${m.id}"> Recordar</label>`}
          <button type="button" class="btn" data-aceptar-mov="${m.id}">Aceptar</button></div></div>`;
    };
    const revisar = pend.length ? `${nProp ? `<div class="fila-botones" style="margin-bottom:10px"><button type="button" class="btn" data-aceptar-todas>${nProp === 1 ? 'Aceptar la propuesta' : `Aceptar las ${nProp} propuestas`}</button></div>` : ''}<div class="movs">${pend.map(filaPend).join('')}</div>`
      : '<p class="ayuda">No hay movimientos por revisar.</p>';

    const faltan = Banco.previstosSinMovimiento(S.catalogo, S.anio);
    const tablaFaltan = faltan.length ? `<table class="lista"><thead><tr><th>Fecha prevista</th><th>Pago</th><th class="ocultar-movil">Cuenta</th><th class="num">Importe</th></tr></thead><tbody>${
      faltan.map(x => `<tr><td>${fmtFecha(x.fecha)}</td><td>${esc(x.nombre)}</td><td class="ocultar-movil">${cuentaDe(x.cuentaId)}</td><td class="num">${fmt(x.importe)}</td></tr>`).join('')}</tbody></table>` : '<p class="ayuda">Todos los pagos previstos hasta la fecha de los extractos han aparecido.</p>';

    const hechos = movs.filter(m => m.asignado).slice().reverse();
    const tablaHechos = hechos.length ? `<table class="lista"><thead><tr><th>Fecha</th><th>Movimiento</th><th class="num">Importe</th><th>Asignado a</th><th></th></tr></thead><tbody>${
      hechos.map(m => `<tr><td>${fmtFecha(m.fecha)}</td><td>${cuentaDe(m.cuentaId)} · ${esc(textoMov(m))}</td><td class="num">${fmt(m.importe)}</td><td>${esc(nombreDestino(m.asignado))}</td><td><button type="button" class="btn sec" data-deshacer-mov="${m.id}">Deshacer</button></td></tr>`).join('')}</tbody></table>` : '<p class="ayuda">Aún no hay movimientos asignados.</p>';

    const reglas = (S.catalogo.reglasBanco || []);
    const tablaReglas = reglas.length ? `<table class="lista"><thead><tr><th>Si el texto contiene</th><th class="ocultar-movil">Cuenta</th><th class="num">Importe</th><th>Se asigna a</th><th></th></tr></thead><tbody>${
      reglas.map(r => `<tr><td>«${esc(r.patron)}»</td><td class="ocultar-movil">${r.cuentaId ? esc(nombreCuenta(r.cuentaId)) : 'Cualquiera'}</td><td class="num">${r.importe === null || r.importe === undefined ? 'Cualquiera' : fmt(r.importe)}</td><td>${esc(nombreDestino(r.destino))}</td><td><button type="button" class="btn sec" data-borrar-regla="${r.id}">Borrar</button></td></tr>`).join('')}</tbody></table>` : '<p class="ayuda">Marca «Recordar» al aceptar un movimiento y la próxima vez se propondrá solo.</p>';

    return `<div class="panel"><h2>Importar extracto</h2>
        <p class="ayuda">Descarga los movimientos desde la banca online (Caixa y su tarjeta en .xls, Laboral en .csv) y elígelos aquí. El archivo se lee en este dispositivo; solo se guardan los movimientos de ${S.anio.anio}. Si importas dos veces el mismo periodo, no se repiten.</p>${imp}</div>
      <div class="panel"><h2>Por revisar <span class="cuantos">${pend.length}</span></h2>
        <p class="ayuda">Elige a qué corresponde cada movimiento: el gasto queda <b>pagado</b> con lo que dice el banco, en la cuenta y la fecha reales. Las propuestas salen de tus reglas o de coincidir importe y fecha con lo previsto.</p>${revisar}</div>
      <div class="panel"><h2>Previstos que aún no han aparecido <span class="cuantos">${faltan.length}</span></h2>
        <p class="ayuda">Pagos previstos sin marcar como pagados, con fecha hasta el último movimiento importado de su cuenta.</p>${tablaFaltan}</div>
      <div class="panel"><details><summary><h2 style="display:inline">Asignados <span class="cuantos">${hechos.length}</span></h2></summary>${tablaHechos}</details></div>
      <div class="panel"><details><summary><h2 style="display:inline">Reglas <span class="cuantos">${reglas.length}</span></h2></summary>${tablaReglas}</details></div>`;
  }

  async function leerArchivoBanco(file) {
    if (!file) return;
    try {
      const r = Banco.leer(file.name, await file.arrayBuffer());
      if (!r.movimientos.length) throw new Error('No hay movimientos en el archivo.');
      archivoBanco = Object.assign({ nombre: file.name }, r);
    } catch (e) { alert('No se ha podido leer el extracto: ' + e.message); archivoBanco = null; }
    render();
  }

  function importarBanco() {
    const cuentaId = ($('[data-banco-cuenta]') || {}).value;
    if (!cuentaId) { alert('Elige de qué cuenta es el extracto.'); return; }
    const r = Banco.importar(S.anio, cuentaId, archivoBanco.movimientos);
    S.catalogo.formatosBanco = S.catalogo.formatosBanco || {};
    S.catalogo.formatosBanco[archivoBanco.formato.firma] = cuentaId;
    archivoBanco = null;
    alert(`${r.nuevos} movimientos nuevos.${r.repetidos ? ` ${r.repetidos} ya estaban importados.` : ''}${r.fuera ? ` ${r.fuera} son de otro año (o anteriores al inicio de ${S.anio.anio}): ábrelo e impórtalos allí.` : ''}`);
    guardar();
  }

  /** Destino elegido en el desplegable de un movimiento. */
  function destinoElegido(id) {
    const v = ($(`[data-destino="${id}"]`) || {}).value || '';
    if (v === 'propuesta') return propuestas[id];
    if (v === 'ignorar') return { tipo: 'ignorar', id: null };
    if (!v || v.startsWith('nuevo-') || v === 'repartir') return v || null;
    const [tipo, ...resto] = v.split(':');
    return { tipo, id: resto.join(':') };
  }

  function aceptarMov(id) {
    const m = S.anio.movimientosBanco.find(x => x.id === id);
    const d = destinoElegido(id);
    const recordar = !!($(`[data-recordar="${id}"]`) || {}).checked;
    if (!d) { alert('Elige a qué corresponde el movimiento.'); return; }
    if (d === 'nuevo-extra') return dlgExtraBanco(m);
    if (d === 'nuevo-traspaso') return dlgTraspasoBanco(m);
    if (d === 'repartir') return dlgRepartir(m, recordar);
    // Reparto propuesto con los importes previstos: se abre para revisarlo.
    if (d.tipo === 'reparto' && d.motivo === 'revisar') return dlgRepartir(m, true, d.partes);
    Banco.asignar(S.anio, id, d);
    if (recordar && d.tipo !== 'extra' && d.tipo !== 'traspaso') Banco.guardarRegla(S.catalogo, m, d, false);
    guardar();
  }

  function aceptarTodas() {
    const lista = S.anio.movimientosBanco.filter(m => !m.asignado && propuestas[m.id] && propuestas[m.id].motivo !== 'revisar');
    if (!confirm(`¿Aceptar ${lista.length === 1 ? 'la propuesta' : 'las ' + lista.length + ' propuestas'}? Puedes deshacer cualquiera en «Asignados».`)) return;
    lista.forEach(m => Banco.asignar(S.anio, m.id, propuestas[m.id]));
    guardar();
  }

  function dlgExtraBanco(m) {
    abrirDialogo(`<h2>Nuevo extra</h2>
      <p class="ayuda" style="margin:0">${fmtFecha(m.fecha)} · ${esc(nombreCuenta(m.cuentaId))} · ${esc(textoMov(m))} · <b>${fmt(m.importe)} €</b></p>
      <label>Nombre<input name="nombre" value="${esc(m.texto)}"></label>
      <label>Partida<select name="partida">${optPartidas('Extras')}</select></label>
      <div class="acciones"><button type="button" class="btn sec" data-accion="cancelar">Cancelar</button><button type="button" class="btn" data-accion="guardar">Crear y asignar</button></div>`, {
      guardar: d => {
        if (!d.nombre.trim()) { alert('Indica un nombre.'); return false; }
        Banco.crearExtra(S.anio, m.id, d.nombre.trim(), d.partida);
        guardar();
      }
    });
  }

  function dlgTraspasoBanco(m) {
    const otras = S.catalogo.cuentas.filter(c => c.id !== m.cuentaId).map(c => [c.id, c.nombre]);
    abrirDialogo(`<h2>Nuevo traspaso</h2>
      <p class="ayuda" style="margin:0">${fmtFecha(m.fecha)} · ${esc(nombreCuenta(m.cuentaId))} · ${esc(textoMov(m))} · <b>${fmt(m.importe)} €</b></p>
      <label>${m.importe < 0 ? 'Va a la cuenta' : 'Viene de la cuenta'}<select name="otra">${opciones(otras, '')}</select></label>
      <label>Nota<input name="nota" value="${esc(m.texto)}"></label>
      <p class="ayuda" style="margin:0">Cuando importes el extracto de la otra cuenta, su movimiento se propondrá para este mismo traspaso.</p>
      <div class="acciones"><button type="button" class="btn sec" data-accion="cancelar">Cancelar</button><button type="button" class="btn" data-accion="guardar">Crear y asignar</button></div>`, {
      guardar: d => { Banco.crearTraspaso(S.anio, m.id, d.otra, d.nota.trim()); guardar(); }
    });
  }

  /** Reparte un movimiento entre varios destinos. previas: partes propuestas [{ tipo, id, importe }] para revisar. */
  function dlgRepartir(m, recordar, previas) {
    const total = Math.abs(m.importe);
    const fila = p => {
      const v = p ? p.tipo + ':' + p.id : '';
      const opc = opcionesDestino(m, v).replace(/<optgroup label="Otras opciones">[\s\S]*?<\/optgroup>/, '').replace(/<option value="propuesta"[^>]*>[^<]*<\/option>/, '');
      return `<div class="dos fila-reparto"><label>Destino<select name="d[]">${opc}</select></label><label>Importe<input name="i[]" inputmode="decimal" value="${p ? esc(String(p.importe).replace('.', ',')) : ''}"></label></div>`;
    };
    abrirDialogo(`<h2>Repartir movimiento</h2>
      <p class="ayuda" style="margin:0">${fmtFecha(m.fecha)} · ${esc(nombreCuenta(m.cuentaId))} · ${esc(textoMov(m))} · <b>${fmt(m.importe)} €</b></p>
      ${previas ? '<p class="ayuda" style="margin:0">Mismo reparto que la última vez, con el importe previsto de cada gasto. El total del banco ha cambiado: corrige los importes hasta que no falte nada.</p>' : ''}
      <div data-partes>${previas ? previas.map(fila).join('') : fila() + fila()}</div>
      <div class="fila-botones"><button type="button" class="btn sec" data-mas-parte>+ Otra parte</button></div>
      <p data-suma class="ayuda" style="margin:0"></p>
      <label class="en-linea"><input type="checkbox" name="recordar" ${recordar ? 'checked' : ''}> Recordar este reparto para movimientos con el mismo texto e importe</label>
      <div class="acciones"><button type="button" class="btn sec" data-accion="cancelar">Cancelar</button><button type="button" class="btn" data-accion="guardar">Repartir</button></div>`, {
      guardar: d => {
        const ds = [...dlgForm.querySelectorAll('[name="d[]"]')].map(x => x.value), is = [...dlgForm.querySelectorAll('[name="i[]"]')].map(x => parseNum(x.value));
        const partes = ds.map((v, k) => ({ v, imp: is[k] })).filter(p => p.v && !Number.isNaN(p.imp) && p.imp);
        if (partes.length < 2) { alert('Indica al menos dos partes con destino e importe.'); return false; }
        const suma = Calc.r2(partes.reduce((t, p) => t + Math.abs(p.imp), 0));
        if (Math.abs(suma - total) >= 0.005) { alert(`Las partes suman ${fmt(suma)} € y el movimiento es de ${fmt(total)} €.`); return false; }
        const destino = { tipo: 'reparto', partes: partes.map(p => { const [tipo, ...r] = p.v.split(':'); return { tipo, id: r.join(':'), importe: Math.abs(p.imp) }; }) };
        Banco.asignar(S.anio, m.id, destino);
        if (d.recordar) Banco.guardarRegla(S.catalogo, m, destino, true);
        guardar();
      }
    });
    const suma = () => {
      const s2 = [...dlgForm.querySelectorAll('[name="i[]"]')].reduce((t, x) => t + (Math.abs(parseNum(x.value)) || 0), 0);
      const el = dlgForm.querySelector('[data-suma]');
      if (el) el.innerHTML = `Repartido: <b>${fmt(Calc.r2(s2))}</b> de ${fmt(total)} € · falta ${fmt(Calc.r2(total - s2))} €`;
    };
    dlgForm.querySelector('[data-mas-parte]').addEventListener('click', e => { e.preventDefault(); dlgForm.querySelector('[data-partes]').insertAdjacentHTML('beforeend', fila()); });
    dlgForm.querySelector('[data-partes]').addEventListener('input', suma);
    suma();
  }

  // ---------- Pestaña Ajustes ----------
  // ---------- Traspasos entre cuentas ----------
  function htmlTraspasos() {
    const a = S.anio.anio;
    const hoy = new Date().toISOString().slice(0, 10);
    const fecha = hoy.slice(0, 4) === String(a) && hoy >= minFecha() ? hoy : minFecha();
    const cs = S.catalogo.cuentas;
    const opc = sel => cs.map(c => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${esc(c.nombre)}</option>`).join('');
    const lista = Calc.traspasosDelAnio(S.anio).sort((x, y) => x.fecha.localeCompare(y.fecha)).map(t =>
      `<tr class="clic" data-editar-traspaso="${t.id}"><td>${fmtFecha(t.fecha)}</td><td>${esc(nombreCuenta(t.origen))} → ${esc(nombreCuenta(t.destino))}</td><td class="ocultar-movil">${esc(t.nota || '')}</td><td class="num">${fmt(t.importe)}${Calc.traspasoHecho(t) ? '' : '<span class="etq">pendiente</span>'}</td></tr>`).join('');
    return `<div class="panel" id="panelTraspasos"><h2>Traspasos entre cuentas</h2>
      <p class="ayuda">Elige una fecha y una cuenta para ver el saldo que tendrá ese día. Si aún hay pagos de esos días sin marcar como pagados, verás el <b>estimado</b>. Después indica cuánto traspasar y a qué cuenta. Los traspasos se reflejan en Tesorería y en Simulación.</p>
      <div class="form-traspaso">
        <label>Fecha<input type="date" data-tr="fecha" value="${fecha}" min="${minFecha()}" max="${a}-12-31"></label>
        <label>Cuenta<select data-tr="origen">${opc(cs[0]?.id)}</select></label>
        <label>Importe a traspasar<input data-tr="importe" inputmode="decimal" autocomplete="off" placeholder="0,00"></label>
        <label>Traspasar a<select data-tr="destino">${opc(cs[1]?.id || cs[0]?.id)}</select></label>
        <label class="ancho">Nota (opcional)<input data-tr="nota" placeholder="Ej.: para amortizar el préstamo"></label>
      </div>
      <div id="trInfo" class="info-traspaso"></div>
      <div class="fila-botones"><button type="button" class="btn" data-anadir-traspaso>Añadir traspaso</button></div>
      ${lista ? `<h3 style="margin:16px 0 6px;font-size:1rem">Traspasos de ${a}</h3><table class="lista"><thead><tr><th>Fecha</th><th>De → A</th><th class="ocultar-movil">Nota</th><th class="num">Importe</th></tr></thead><tbody>${lista}</tbody></table>` : ''}
    </div>`;
  }

  /** Lee el formulario de traspaso de Ajustes. */
  function leerFormTraspaso() {
    const v = k => (document.querySelector('[data-tr="' + k + '"]') || {}).value || '';
    return { fecha: v('fecha'), origen: v('origen'), destino: v('destino'), importeTxt: v('importe'), nota: v('nota').trim() };
  }

  /** Texto con el saldo de una cuenta en una fecha (real o estimado). */
  function textoSaldo(id, fecha, opciones) {
    const s = Calc.saldoEnFecha(S.catalogo, S.anio, id, fecha, opciones);
    const n = s.pendientes.length;
    const val = n ? s.estimado : s.real;
    return {
      valor: val,
      html: `<b class="${val < 0 ? 'neg' : ''}">${fmt(val)} €</b> ${n
        ? `<span class="etq" title="${esc(s.pendientes.map(p => fmtFecha(p.fecha) + ' ' + p.nombre + ' ' + fmt(-p.importe) + ' €').join('\n'))}">estimado</span> <span class="sub">incluye ${n} pago${n > 1 ? 's' : ''} aún sin marcar como pagado${n > 1 ? 's' : ''}; con lo ya pagado serían ${fmt(s.real)} €</span>`
        : '<span class="etq">dato real</span>'}`
    };
  }

  /** Actualiza el saldo mostrado en el formulario de traspaso. */
  function actualizarTraspaso() {
    const info = document.getElementById('trInfo');
    if (!info) return;
    const f = leerFormTraspaso();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.fecha) || !f.origen) { info.innerHTML = ''; return; }
    const o = textoSaldo(f.origen, f.fecha), d = textoSaldo(f.destino, f.fecha);
    const imp = parseNum(f.importeTxt);
    let html = `<div>Saldo de <b>${esc(nombreCuenta(f.origen))}</b> el ${fmtFecha(f.fecha)}: ${o.html}</div>`;
    if (f.destino && f.destino !== f.origen) html += `<div>Saldo de <b>${esc(nombreCuenta(f.destino))}</b> ese día: ${d.html}</div>`;
    if (imp > 0 && f.destino !== f.origen) {
      const o2 = Calc.r2(o.valor - imp), d2 = Calc.r2(d.valor + imp);
      html += `<div class="tras">Tras traspasar ${fmt(imp)} €: ${esc(nombreCuenta(f.origen))} <b class="${o2 < 0 ? 'neg' : ''}">${fmt(o2)} €</b> · ${esc(nombreCuenta(f.destino))} <b class="${d2 < 0 ? 'neg' : ''}">${fmt(d2)} €</b></div>`;
    }
    info.innerHTML = html;
  }

  function anadirTraspaso() {
    const f = leerFormTraspaso();
    const a = String(S.anio.anio);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.fecha) || f.fecha.slice(0, 4) !== a) { alert(`Indica una fecha de ${a}.`); return; }
    if (f.origen === f.destino) { alert('La cuenta de origen y la de destino tienen que ser distintas.'); return; }
    const imp = parseNum(f.importeTxt);
    if (!(imp > 0)) { alert('Indica un importe a traspasar mayor que 0.'); return; }
    S.anio.transferencias.push({ id: nuevoId('t'), fecha: f.fecha, origen: f.origen, destino: f.destino, importe: Calc.r2(imp), nota: f.nota });
    guardar();
    estado(`Traspaso de ${fmt(imp)} € añadido`);
  }

  function dlgTraspaso(id) {
    dlgReal = [['transferencias', id]];
    const t = S.anio.transferencias.find(x => x.id === id);
    if (!t) return;
    const a = S.anio.anio;
    abrirDialogo(`
      <h2>Traspaso</h2>
      <div class="dos">
        <label>Fecha<input type="date" name="fecha" value="${t.fecha}" min="${minFecha()}" max="${a}-12-31"></label>
        <label>Importe<input name="importe" inputmode="decimal" value="${t.importe}"></label>
      </div>
      <div class="dos">
        <label>De<select name="origen">${optCuentas(t.origen, false)}</select></label>
        <label>A<select name="destino">${optCuentas(t.destino, false)}</select></label>
      </div>
      <label>Nota<input name="nota" value="${esc(t.nota || '')}"></label>
      <label class="en-linea"><input type="checkbox" name="realizado" ${Calc.traspasoHecho(t) ? 'checked' : ''} ${t.banco ? 'disabled' : ''}> Ya se ha hecho (cuenta en Tesorería)</label>
      ${t.banco ? '<p class="ayuda" style="margin:0">Hecho según el extracto del banco.</p>' : ''}
      <div class="info" data-info-tr></div>
      <div class="acciones">
        <button type="button" class="btn peligro izq" data-accion="borrar">Borrar</button>
        <button type="button" class="btn sec" data-accion="cancelar">Cancelar</button>
        <button type="button" class="btn" data-accion="guardar">Guardar</button>
      </div>`, {
      borrar: () => {
        if (!confirm('¿Borrar este traspaso?')) return false;
        S.anio.transferencias = S.anio.transferencias.filter(x => x.id !== id);
        guardar();
      },
      guardar: d => {
        const imp = leerImporte(d.importe, true);
        if (imp === undefined) return false;
        if (!(imp > 0)) { alert('El importe tiene que ser mayor que 0.'); return false; }
        if (!d.fecha || d.fecha.slice(0, 4) !== String(a)) { alert(`Indica una fecha de ${a}.`); return false; }
        if (d.origen === d.destino) { alert('La cuenta de origen y la de destino tienen que ser distintas.'); return false; }
        Object.assign(t, { fecha: d.fecha, importe: imp, origen: d.origen, destino: d.destino, nota: d.nota.trim(), realizado: !!d.realizado || undefined });
        guardar();
      }
    });
    // Saldo de la cuenta de origen ese día, sin contar este traspaso.
    const info = dlgForm.querySelector('[data-info-tr]');
    const pinta = () => {
      if (!info.isConnected) return; // el formulario del diálogo se reutiliza
      const fd = dlgForm.querySelector('[name=fecha]').value, o = dlgForm.querySelector('[name=origen]').value;
      info.innerHTML = /^\d{4}-\d{2}-\d{2}$/.test(fd) ? `Saldo de <b>${esc(nombreCuenta(o))}</b> el ${fmtFecha(fd)} antes de este traspaso: ${textoSaldo(o, fd, { sinTraspaso: id }).html}` : '';
    };
    dlgForm.addEventListener('change', pinta);
    pinta();
  }

  /** Dónde se guardan los datos y cómo conectar con OneDrive. */
  function htmlAlmacen() {
    if (Storage.enOneDrive()) {
      const c = OneDrive.carpeta;
      return `<p>Los datos se guardan en <b>OneDrive</b>, en la carpeta <b>${esc(c.nombre)}</b>${c.propia ? ' de tu OneDrive' : ' que te han compartido'}. Cada día se guarda una copia en su subcarpeta «copias».</p>
        ${c.propia ? `<p class="ayuda">Para compartirla con tu pareja: en OneDrive, pulsa «Compartir» sobre la carpeta «${esc(c.nombre)}», escribe el correo de su cuenta Microsoft y deja el permiso para editar. Después, en su móvil u ordenador, que abra esta aplicación, entre con su cuenta y pegue el enlace que le llegue.</p>` : ''}
        <div class="fila-botones" style="margin-bottom:10px"><button type="button" class="btn sec" data-od="carpeta">Cambiar de carpeta</button><button type="button" class="btn sec" data-od="desconectar">Cerrar la sesión de Microsoft</button></div>`;
    }
    if (!Auth.configurado()) return '<p class="ayuda">Los datos se guardan en este navegador. La conexión con OneDrive todavía no está configurada.</p>';
    if (!Auth.disponible()) return '<p class="ayuda">Los datos se guardan en este navegador. Para conectar con OneDrive, abre la aplicación desde su dirección web.</p>';
    return '<p>Los datos se guardan en <b>este navegador</b>.</p><div class="fila-botones" style="margin-bottom:10px"><button type="button" class="btn" data-od="conectar">Conectar con OneDrive</button></div>';
  }

  function htmlAjustes() {
    const cuentas = S.catalogo.cuentas.map(c => `<tr class="clic" data-editar-cuenta="${c.id}"><td><span class="punto" style="background:${c.color}"></span>${esc(c.nombre)}${Calc.esTarjeta(c) ? ` <span class="etq">tarjeta · la paga ${esc(nombreCuenta(c.pagaDesde))}</span>` : ''}</td><td class="num">${fmt(Number(S.anio.saldosIniciales[c.id]) || 0)}</td></tr>`).join('');
    const chips = (lista, tipo) => lista.map((p, k) => `<span class="chip">${esc(p)}<button type="button" data-quitar-${tipo}="${k}" aria-label="Quitar ${esc(p)}">×</button></span>`).join('');
    return `
      <div class="panel"><h2>Cuentas</h2>
        <p class="ayuda">El saldo inicial es lo que hay en la cuenta el ${nombreInicio()} de ${S.anio.anio}; la vista de tesorería parte de él. En una tarjeta de crédito, el saldo es lo que se debe (en negativo).</p>
        <table class="lista"><thead><tr><th>Cuenta</th><th class="num">Saldo a ${nombreInicio()}</th></tr></thead><tbody>${cuentas}</tbody></table>
        <div class="fila-botones" style="margin-top:10px"><button type="button" class="btn" data-nueva-cuenta>+ Nueva cuenta</button></div></div>
      ${htmlTraspasos()}
      <div class="panel"><h2>Bloqueo con PIN</h2>${htmlBloqueo()}</div>
      <div class="panel"><h2>Partidas</h2><div class="chips">${chips(S.catalogo.partidas, 'partida')}</div>
        <div class="fila-botones"><button type="button" class="btn sec" data-nueva-partida>+ Añadir partida</button></div></div>
      <div class="panel"><h2>Formas de pago</h2><div class="chips">${chips(S.catalogo.modosPago, 'modo')}</div>
        <div class="fila-botones"><button type="button" class="btn sec" data-nuevo-modo>+ Añadir forma de pago</button></div></div>
      <div class="panel"><h2>Años</h2>${htmlAnios()}</div>
      <div class="panel"><h2>Avisos de ${S.anio.anio}</h2>${htmlHistorialAvisos()}</div>
      <div class="panel"><h2>Datos</h2>
        ${htmlAlmacen()}
        <div class="fila-botones">
          <button type="button" class="btn sec" data-exportar>Descargar copia (JSON)</button>
          <label class="btn sec" style="display:inline-block">Cargar copia (JSON)<input type="file" accept=".json,application/json" data-importar hidden></label>
          <label class="btn sec" style="display:inline-block" title="Sustituye solo los años que contiene el archivo; el resto de años no se toca">Cargar años de una copia<input type="file" accept=".json,application/json" data-importar-anios hidden></label>
          ${Storage.enOneDrive() ? '' : '<button type="button" class="btn peligro" data-reset>Volver a los datos de prueba</button>'}
        </div></div>`;
  }

  // ---------- Diálogos ----------
  const dlg = $('#dlg');
  const dlgForm = $('#dlgForm');
  let dlgAcciones = {};

  // Dato que edita el próximo diálogo, para ofrecer «Volver al dato real» en la Simulación: [[tipo, id, mes?], …]
  let dlgReal = null;
  function abrirDialogo(html, acciones) {
    const datos = dlgReal || [];
    dlgReal = null;
    if (S.anio !== S.real && html.includes('data-accion="guardar"')) {
      html = html.replace('</h2>', '</h2><p class="nota-sim">Simulación: lo que cambies aquí no afecta a Presupuesto ni a Tesorería.</p>');
      if (datos.some(([t, id, m]) => simul(t, id, m))) {
        html = html.replace('<div class="acciones">', '<div class="acciones"><button type="button" class="btn sec" data-accion="real" title="Quita el cambio simulado">Volver al dato real</button>');
        acciones = Object.assign({}, acciones, {
          real: () => {
            datos.forEach(([t, id, m]) => Calc.quitarSimulacion(S.real, t, id, m));
            S.anio = Calc.aplicarSimulacion(S.real);
            guardar();
          }
        });
      }
    }
    dlgForm.innerHTML = html;
    dlgAcciones = acciones;
    dlg.showModal();
    const primero = dlgForm.querySelector('input:not([type=checkbox]):not([type=hidden]), select');
    if (primero && window.matchMedia('(min-width: 761px)').matches) primero.focus();
  }
  dlgForm.addEventListener('click', e => {
    const b = e.target.closest('button[data-accion]');
    if (!b) return;
    e.preventDefault();
    const fn = dlgAcciones[b.dataset.accion];
    if (!fn) { dlg.close(); return; }
    const datos = Object.fromEntries(new FormData(dlgForm).entries());
    dlgForm.querySelectorAll('input[type=checkbox]').forEach(cb => { if (!cb.name.endsWith('[]')) datos[cb.name] = cb.checked; });
    datos._meses = [...dlgForm.querySelectorAll('input[name="meses[]"]:checked')].map(cb => Number(cb.value));
    // Las acciones pueden ser asíncronas (p. ej. comprobar el PIN): se cierra cuando terminan sin devolver false.
    Promise.resolve(fn(datos)).then(r => { if (r !== false) dlg.close(); });
  });
  dlgForm.addEventListener('submit', e => {
    e.preventDefault();
    const b = dlgForm.querySelector('button[data-accion="guardar"]');
    if (b) b.click();
  });

  const opciones = (lista, actual) => lista.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(actual) ? 'selected' : ''}>${esc(t)}</option>`).join('');
  const optCuentas = (actual, conVacia = true) => opciones((conVacia ? [['', 'Sin asignar']] : []).concat(S.catalogo.cuentas.map(c => [c.id, c.nombre])), actual);
  const optMeses = actual => opciones(MESES.map((n, i) => [i + 1, n]), actual);
  const optPartidas = actual => {
    const l = S.catalogo.partidas.includes(actual) || !actual ? S.catalogo.partidas : S.catalogo.partidas.concat([actual]);
    return opciones(l.map(p => [p, p]), actual);
  };
  const leerImporte = (txt, obligatorio) => {
    const n = parseNum(txt);
    if (Number.isNaN(n)) { alert('El importe no es un número válido.'); return undefined; }
    if (n === null && obligatorio) { alert('Indica un importe.'); return undefined; }
    return n;
  };

  /** Selector "fijado / pagado" para un importe escrito a mano. */
  const selEstado = (pagado, ayuda = true) => `<label>Este importe está<select name="estado">
      <option value="conocido" ${pagado ? '' : 'selected'}>Fijado (aún sin pagar)</option>
      <option value="pagado" ${pagado ? 'selected' : ''}>Pagado (ya ha salido del banco)</option></select></label>${ayuda ? '<p class="ayuda" style="margin:0">Solo los pagados cuentan en Tesorería.</p>' : ''}`;

  function setValor(conceptoId, m, cambios) {
    const v = S.anio.valores[conceptoId] = S.anio.valores[conceptoId] || {};
    const e = Object.assign({}, v[m] || {}, cambios);
    if (e.real === null || e.real === undefined || e.real === '') delete e.real;
    if (!e.pausa) delete e.pausa;
    if (!e.fecha) delete e.fecha;
    if (!e.pagado || e.real === undefined) delete e.pagado;
    if (Object.keys(e).length) v[m] = e; else delete v[m];
    if (!Object.keys(v).length) delete S.anio.valores[conceptoId];
  }

  /** Campo «Fecha» de un mes, para Tesorería y Simulación (en Presupuesto solo cuenta el día de cargo). */
  function campoFechaMes(m, actual, porDefecto, bloqueada) {
    if (S.vista === 'presupuesto') return '';
    const a = S.anio.anio, mm = String(m).padStart(2, '0');
    return `<label>Fecha de este mes<input type="date" name="fecha" value="${actual || porDefecto}" min="${a}-${mm}-01" max="${Calc.fechaDia(a, m, 31)}" ${bloqueada ? 'disabled' : ''}></label>
      <p class="ayuda" style="margin:0">${bloqueada ? 'Fecha real del extracto del banco: no se cambia aquí.' : `Solo para este mes; si no la cambias, se usa el día de cargo (${ddmm(porDefecto)}).`}</p>`;
  }
  /** Lee la fecha del diálogo: null si no hay campo, si está vacía o si es la de por defecto. undefined si no es válida. */
  function leerFechaMes(d, m, porDefecto) {
    if (S.vista === 'presupuesto' || d.fecha === undefined) return null;
    if (!d.fecha || d.fecha === porDefecto) return null;
    if (Number(d.fecha.slice(5, 7)) !== m || d.fecha.slice(0, 4) !== String(S.anio.anio)) { alert(`La fecha tiene que ser de ${MESES[m - 1].toLowerCase()} de ${S.anio.anio}.`); return undefined; }
    return d.fecha;
  }

  function dlgCelda(id, m) {
    dlgReal = [['valores', id, m]];
    const c = S.anio.conceptos.find(x => x.id === id);
    const r = S.calc.conceptos[id].meses[m - 1];
    const e = (S.anio.valores[id] || {})[m] || {};
    let etiqueta = 'Importe real o seguro de este mes', previsto = Number(c.importe) || 0, info = '';
    // Los meses en que solo se aparta dinero a la hucha no son un pago: no se pueden marcar como pagados.
    const conPago = !conHucha(c) || r.esPago;
    const fDef = Calc.fechaDia(S.anio.anio, m, c.dia);
    if (conHucha(c)) {
      if (r.esPago) {
        if (c.frecuencia === 'MH') {
          etiqueta = 'Factura real de este mes';
          info = `Cuota fija: ${fmt(r.aportacion)} €. La hucha no cubre: <b>${fmt(r.faltante)} €</b>. Hucha tras este mes: <b>${fmt(r.hucha)} €</b>.`;
        } else {
          etiqueta = 'Pago real de este mes';
          info = `Mes de pago. Ya apartado: <b>${fmt(r.cubierto + r.hucha)} €</b>.<br>
            Falta por cubrir: <b>${fmt(r.faltante)} €</b>.`;
        }
      } else {
        etiqueta = 'Aportación real a la hucha este mes';
        previsto = Calc.r2(Math.max(0, (Number(c.importe) || 0) - (r.hucha - r.aportacion)) / Calc.mesesHastaPago(c, m));
        info = `Este mes se aparta dinero para el pago de ${MESES[(c.mesPago || 1) - 1]}. Si apartas menos, los meses siguientes compensan solos. Hucha tras este mes: <b>${fmt(r.hucha)} €</b>.`;
      }
    } else if (c.frecuencia === 'V') {
      etiqueta = 'Gasto de este mes';
      previsto = 0;
      info = 'Gasto variable: no tiene presupuesto. Escribe lo que se ha gastado.';
    }
    abrirDialogo(`
      <h2>${esc(c.nombre)} · ${MESES[m - 1]}</h2>
      ${info ? `<div class="info">${info}</div>` : ''}
      <label>${etiqueta}<input name="real" inputmode="decimal" autocomplete="off" value="${e.real ?? ''}" placeholder="Estimado: ${fmt(previsto)}"></label>
      ${conPago ? campoFechaMes(m, e.fecha, fDef, e.banco && !r.pendiente) : ''}
      ${conPago ? selEstado(!!e.pagado) : ''}
      <label class="check"><input type="checkbox" name="pausa" ${e.pausa ? 'checked' : ''}> En pausa este mes (no se paga ni se aparta nada)</label>
      <div class="acciones">
        <button type="button" class="btn sec izq" data-accion="previsto">Volver a lo estimado</button>
        <button type="button" class="btn sec" data-accion="cancelar">Cancelar</button>
        <button type="button" class="btn" data-accion="guardar">Guardar</button>
      </div>`, {
      previsto: () => { setValor(id, m, { real: null, pausa: false, pagado: false, fecha: null }); guardar(); },
      guardar: d => {
        const n = leerImporte(d.real, false);
        if (n === undefined) return false;
        const fecha = conPago ? leerFechaMes(d, m, fDef) : null;
        if (fecha === undefined) return false;
        setValor(id, m, Object.assign({ real: n, pausa: d.pausa, pagado: conPago && d.estado === 'pagado' }, S.vista === 'presupuesto' || (e.banco && !r.pendiente) ? {} : { fecha }));
        guardar();
      }
    });
  }

  function dlgIngresoMes(id, m) {
    dlgReal = [['ingresosValores', id, m]];
    const ing = S.anio.ingresos.find(x => x.id === id);
    const r = calcularIngreso(ing, S.anio, m);
    const e = ((S.anio.ingresosValores[id] || {})[m]) || {};
    const fDef = Calc.fechaDia(S.anio.anio, m, ing.dia);
    abrirDialogo(`
      <h2>${esc(ing.nombre)} · ${MESES[m - 1]}</h2>
      <label>Importe real cobrado<input name="real" inputmode="decimal" value="${e.real ?? ''}" placeholder="Estimado: ${fmt(r.toca ? ing.importe : 0)}"></label>
      ${campoFechaMes(m, e.fecha, fDef, e.banco)}
      <label class="en-linea"><input type="checkbox" name="cobrado" ${r.cobrado ? 'checked' : ''} ${e.banco ? 'disabled' : ''}> Ya se ha cobrado (cuenta en Tesorería)</label>
      ${e.banco ? '<p class="ayuda" style="margin:0">Cobrado según el extracto del banco.</p>' : ''}
      <div class="acciones">
        <button type="button" class="btn sec izq" data-accion="previsto">Volver a lo estimado</button>
        <button type="button" class="btn sec" data-accion="cancelar">Cancelar</button>
        <button type="button" class="btn" data-accion="guardar">Guardar</button>
      </div>`, {
      previsto: () => { if (S.anio.ingresosValores[id]) delete S.anio.ingresosValores[id][m]; guardar(); },
      guardar: d => {
        const n = leerImporte(d.real, false);
        if (n === undefined) return false;
        const fecha = e.banco ? null : S.vista === 'presupuesto' ? (e.fecha || null) : leerFechaMes(d, m, fDef);
        if (fecha === undefined) return false;
        const v = S.anio.ingresosValores[id] = S.anio.ingresosValores[id] || {};
        const banco = e.banco ? { banco: true, movs: e.movs, antes: e.antes } : {};
        if (n === null && !d.cobrado && !e.banco && !fecha) delete v[m];
        else v[m] = Object.assign({}, banco, n === null ? {} : { real: n }, d.cobrado || e.banco ? { cobrado: true } : {}, fecha ? { fecha } : {});
        guardar();
      }
    });
  }

  function dlgConcepto(id) {
    dlgReal = [['conceptos', id], ['huchasIniciales', id]];
    const c = id ? S.anio.conceptos.find(x => x.id === id) : { nombre: '', partida: S.catalogo.partidas[0], cuentaId: S.catalogo.cuentas[0]?.id, frecuencia: 'M', mesPago: S.mes, dia: 1, importe: '', modoPago: S.catalogo.modosPago[0], pendiente: false, notas: '' };
    const huchaIni = id ? (S.anio.huchasIniciales[id] ?? '') : '';
    abrirDialogo(`
      <h2>${id ? 'Editar concepto' : 'Nuevo concepto'}</h2>
      <label>Nombre<input name="nombre" required value="${esc(c.nombre)}"></label>
      <div class="dos">
        <label>Partida<select name="partida">${optPartidas(c.partida)}</select></label>
        <label>Cuenta<select name="cuentaId">${optCuentas(c.cuentaId)}</select></label>
      </div>
      <div class="dos">
        <label>Frecuencia<select name="frecuencia" data-frec>${opciones(Object.entries(FRECUENCIAS).map(([k, f]) => [k, f.nombre]), c.frecuencia)}</select></label>
        <label data-solo-periodico>Mes del primer pago del año<select name="mesPago">${optMeses(c.mesPago || 1)}</select></label>
      </div>
      <div class="dos">
        <label><span data-etq-importe>Importe</span><input name="importe" inputmode="decimal" value="${c.importe ?? ''}"></label>
        <label>Día de cargo<input name="dia" inputmode="numeric" value="${c.dia ?? ''}"></label>
      </div>
      <div class="dos">
        <label>Forma de pago<select name="modoPago">${opciones(S.catalogo.modosPago.map(p => [p, p]), c.modoPago)}</select></label>
        <label data-solo-hucha>Hucha a 1 de enero<input name="huchaIni" inputmode="decimal" value="${huchaIni}" placeholder="0,00"></label>
      </div>
      <label class="check"><input type="checkbox" name="pendiente" ${c.pendiente ? 'checked' : ''}> Pendiente de datos (mostrar aviso)</label>
      <label>Notas<input name="notas" value="${esc(c.notas || '')}"></label>
      <div class="acciones">
        ${id ? '<button type="button" class="btn peligro izq" data-accion="borrar">Borrar</button>' : ''}
        <button type="button" class="btn sec" data-accion="cancelar">Cancelar</button>
        <button type="button" class="btn" data-accion="guardar">Guardar</button>
      </div>`, {
      borrar: () => {
        if (!confirm(`¿Borrar "${c.nombre}" y todos sus valores de ${S.anio.anio}?`)) return false;
        S.anio.conceptos = S.anio.conceptos.filter(x => x.id !== id);
        delete S.anio.valores[id];
        delete S.anio.huchasIniciales[id];
        guardar();
      },
      guardar: d => {
        if (!d.nombre.trim()) { alert('Indica un nombre.'); return false; }
        const imp = leerImporte(d.importe, false);
        const hi = leerImporte(d.huchaIni, false);
        if (imp === undefined || hi === undefined) return false;
        const obj = id ? c : { id: nuevoId('c') };
        Object.assign(obj, {
          nombre: d.nombre.trim(), partida: d.partida, cuentaId: d.cuentaId, frecuencia: d.frecuencia,
          mesPago: Number(d.mesPago), dia: Number(d.dia) || '', importe: imp ?? 0, modoPago: d.modoPago,
          pendiente: d.pendiente, notas: d.notas.trim()
        });
        if (!id) S.anio.conceptos.push(obj);
        if (usaHucha(obj) && hi) S.anio.huchasIniciales[obj.id] = hi; else delete S.anio.huchasIniciales[obj.id];
        guardar();
      }
    });
    const ajustar = () => {
      const f = dlgForm.querySelector('[data-frec]').value;
      const periodico = ['T', 'C', 'S', 'A'].includes(f);
      dlgForm.querySelector('[data-solo-periodico]').style.visibility = periodico ? 'visible' : 'hidden';
      dlgForm.querySelector('[data-solo-hucha]').style.visibility = (periodico || f === 'MH') ? 'visible' : 'hidden';
      dlgForm.querySelector('[data-etq-importe]').textContent =
        periodico ? 'Importe de cada pago' : f === 'MH' ? 'Cuota mensual fija' : f === 'V' ? 'Importe (no se usa)' : 'Importe mensual';
    };
    dlgForm.querySelector('[data-frec]').addEventListener('change', ajustar);
    ajustar();
  }

  function dlgIngreso(id) {
    dlgReal = [['ingresos', id]];
    const ing = id ? S.anio.ingresos.find(x => x.id === id) : { nombre: '', cuentaId: S.catalogo.cuentas[0]?.id, importe: '', meses: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] };
    abrirDialogo(`
      <h2>${id ? 'Editar ingreso' : 'Nuevo ingreso'}</h2>
      <label>Nombre<input name="nombre" value="${esc(ing.nombre)}"></label>
      <div class="dos">
        <label>Cuenta<select name="cuentaId">${optCuentas(ing.cuentaId, false)}</select></label>
        <label>Importe<input name="importe" inputmode="decimal" value="${ing.importe}"></label>
      </div>
      <label>Día de cobro<input name="dia" inputmode="numeric" value="${ing.dia ?? 1}"></label>
      <label>Meses en que se cobra</label>
      <div class="meses-check">${MESES_CORTOS.map((n, i) => `<label><input type="checkbox" name="meses[]" value="${i + 1}" ${ing.meses.includes(i + 1) ? 'checked' : ''}>${n}</label>`).join('')}</div>
      <div class="acciones">
        ${id ? '<button type="button" class="btn peligro izq" data-accion="borrar">Borrar</button>' : ''}
        <button type="button" class="btn sec" data-accion="cancelar">Cancelar</button>
        <button type="button" class="btn" data-accion="guardar">Guardar</button>
      </div>`, {
      borrar: () => {
        if (!confirm(`¿Borrar el ingreso "${ing.nombre}"?`)) return false;
        S.anio.ingresos = S.anio.ingresos.filter(x => x.id !== id);
        delete S.anio.ingresosValores[id];
        guardar();
      },
      guardar: d => {
        const imp = leerImporte(d.importe, true);
        if (imp === undefined) return false;
        if (!d.nombre.trim()) { alert('Indica un nombre.'); return false; }
        const obj = id ? ing : { id: nuevoId('i') };
        Object.assign(obj, { nombre: d.nombre.trim(), cuentaId: d.cuentaId, importe: imp, meses: d._meses, dia: Math.min(31, Math.max(1, Number(d.dia) || 1)) });
        if (!id) S.anio.ingresos.push(obj);
        guardar();
      }
    });
  }

  /** Fecha propuesta para un extra nuevo del mes m: hoy si cae en ese mes; si no, el día 1. */
  function fechaPorDefecto(m) {
    const h = new Date();
    if (h.getFullYear() === S.anio.anio && h.getMonth() + 1 === m) return `${S.anio.anio}-${String(m).padStart(2, '0')}-${String(h.getDate()).padStart(2, '0')}`;
    return `${S.anio.anio}-${String(m).padStart(2, '0')}-01`;
  }
  /** La fecha de un extra tiene que caer dentro del año abierto. */
  function validarFecha(v) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v || '')) { alert('Indica la fecha de pago.'); return null; }
    const a = String(S.anio.anio);
    if (v < minFecha()) { alert(`La fecha es anterior al ${nombreInicio()} de ${a}. Solo se apuntan extras a partir de esa fecha.`); return null; }
    if (v > a + '-12-31') { alert(`La fecha es de ${v.slice(0, 4)}. Apúntalo en ese año.`); return null; }
    return v;
  }

  function dlgExtra(id, mesPorDefecto) {
    dlgReal = [['extras', id]];
    const x = id ? S.anio.extras.find(e => e.id === id) : { nombre: '', partida: 'Extras', cuentaId: S.catalogo.cuentas[0]?.id, fecha: fechaPorDefecto(mesPorDefecto || S.mes), importe: '', real: false };
    abrirDialogo(`
      <h2>${id ? 'Editar extra' : 'Nuevo extra puntual'}</h2>
      <label>Concepto<input name="nombre" value="${esc(x.nombre)}"></label>
      <div class="dos">
        <label>Fecha de pago<input type="date" name="fecha" value="${id ? fechaX(x) : x.fecha}" min="${minFecha()}" max="${S.anio.anio}-12-31" required></label>
        <label>Importe<input name="importe" inputmode="decimal" value="${x.importe}"></label>
      </div>
      <div class="dos">
        <label>Partida<select name="partida">${optPartidas(x.partida)}</select></label>
        <label>Cuenta<select name="cuentaId">${optCuentas(x.cuentaId)}</select></label>
      </div>
      <label>Estado<select name="estado">
        <option value="previsto" ${estadoExtra(x) === 'previsto' ? 'selected' : ''}>Estimado (importe aproximado)</option>
        <option value="conocido" ${estadoExtra(x) === 'conocido' ? 'selected' : ''}>Fijado (aún sin pagar)</option>
        <option value="pagado" ${estadoExtra(x) === 'pagado' ? 'selected' : ''}>Pagado (ya ha salido del banco)</option></select></label>
      <p class="ayuda" style="margin:0">Solo los pagados cuentan en Tesorería.</p>
      <div class="acciones">
        ${id ? '<button type="button" class="btn peligro izq" data-accion="borrar">Borrar</button>' : ''}
        <button type="button" class="btn sec" data-accion="cancelar">Cancelar</button>
        <button type="button" class="btn" data-accion="guardar">Guardar</button>
      </div>`, {
      borrar: () => {
        if (!confirm(`¿Borrar el extra "${x.nombre}"?`)) return false;
        S.anio.extras = S.anio.extras.filter(e => e.id !== id);
        guardar();
      },
      guardar: d => {
        const imp = leerImporte(d.importe, true);
        if (imp === undefined) return false;
        if (!d.nombre.trim()) { alert('Indica un concepto.'); return false; }
        const fecha = validarFecha(d.fecha);
        if (!fecha) return false;
        const obj = id ? x : { id: nuevoId('x') };
        Object.assign(obj, { nombre: d.nombre.trim(), fecha, mes: Number(fecha.slice(5, 7)), importe: imp, partida: d.partida, cuentaId: d.cuentaId, real: d.estado !== 'previsto', pagado: d.estado === 'pagado' });
        if (!id) S.anio.extras.push(obj);
        guardar();
      }
    });
  }

  function dlgRapido() {
    const grupos = gruposConceptos().map(([p, l]) => `<optgroup label="${esc(p)}">${l.map(c => `<option value="${c.id}">${esc(c.nombre)}</option>`).join('')}</optgroup>`).join('');
    abrirDialogo(`
      <h2>Apuntar un gasto</h2>
      <label>¿Qué es?<select name="concepto" data-rapido><option value="">— Gasto extra puntual —</option>${grupos}</select></label>
      <div class="dos">
        <label data-solo-concepto>Mes<select name="mes">${optMeses(S.mes)}</select></label>
        <label data-solo-extra>Fecha de pago<input type="date" name="fecha" value="${fechaPorDefecto(S.mes)}" min="${minFecha()}" max="${S.anio.anio}-12-31"></label>
        <label>Importe<input name="importe" inputmode="decimal" autocomplete="off"></label>
      </div>
      ${selEstado(true, false)}
      <div data-solo-extra>
        <label>Descripción<input name="nombre" placeholder="Ej.: reparación lavadora"></label>
        <div class="dos" style="margin-top:10px">
          <label>Partida<select name="partida">${optPartidas('Extras')}</select></label>
          <label>Cuenta<select name="cuentaId">${optCuentas(S.catalogo.cuentas[0]?.id)}</select></label>
        </div>
      </div>
      <div class="acciones">
        <button type="button" class="btn sec" data-accion="cancelar">Cancelar</button>
        <button type="button" class="btn" data-accion="guardar">Guardar</button>
      </div>`, {
      guardar: d => {
        const imp = leerImporte(d.importe, true);
        if (imp === undefined) return false;
        if (d.concepto) {
          setValor(d.concepto, Number(d.mes), { real: imp, pausa: false, pagado: d.estado === 'pagado' });
        } else {
          if (!d.nombre.trim()) { alert('Indica una descripción.'); return false; }
          const fecha = validarFecha(d.fecha);
          if (!fecha) return false;
          S.anio.extras.push({ id: nuevoId('x'), nombre: d.nombre.trim(), fecha, mes: Number(fecha.slice(5, 7)), importe: imp, partida: d.partida, cuentaId: d.cuentaId, real: true, pagado: d.estado === 'pagado' });
        }
        guardar();
      }
    });
    const sel = dlgForm.querySelector('[data-rapido]');
    const ajustar = () => {
      dlgForm.querySelectorAll('[data-solo-extra]').forEach(el => { el.style.display = sel.value ? 'none' : ''; });
      dlgForm.querySelectorAll('[data-solo-concepto]').forEach(el => { el.style.display = sel.value ? '' : 'none'; });
    };
    sel.addEventListener('change', ajustar);
    ajustar();
  }

  function dlgCuenta(id) {
    const c = id ? cuenta(id) : { nombre: '', color: '#0ea5e9' };
    const pagadoras = S.catalogo.cuentas.filter(x => x.id !== id && !Calc.esTarjeta(x)).map(x => [x.id, x.nombre]);
    const usanModo = m => S.anio.conceptos.filter(x => x.modoPago === m && x.cuentaId !== id).length;
    const modos = S.catalogo.modosPago.filter(usanModo).map(m => [m, `${m} (${usanModo(m)})`]);
    abrirDialogo(`
      <h2>${id ? 'Editar cuenta' : 'Nueva cuenta'}</h2>
      <label>Nombre<input name="nombre" value="${esc(c.nombre)}"></label>
      <div class="dos">
        <label>Color<input type="color" name="color" value="${c.color}"></label>
        <label>Saldo a ${nombreInicio()} de ${S.anio.anio}<input name="saldo" inputmode="decimal" value="${id ? (S.anio.saldosIniciales[id] ?? '') : ''}"></label>
      </div>
      <label>Tipo<select name="tipo">${opciones([['', 'Cuenta bancaria'], ['tarjeta', 'Tarjeta de crédito (se carga después)']], c.tipo || '')}</select></label>
      <div data-solo-tarjeta>
        <p class="ayuda" style="margin:0">Las compras se acumulan en la tarjeta (su saldo es lo que se debe, en negativo). El día de cargo, la cuenta que la paga liquida lo comprado hasta el día de corte del mes anterior.</p>
        <label>Se paga desde<select name="pagaDesde">${opciones(pagadoras, c.pagaDesde)}</select></label>
        <div class="dos">
          <label>Día de corte<input name="diaCorte" type="number" min="1" max="31" value="${c.diaCorte || 27}"></label>
          <label>Día de cargo<input name="diaCargo" type="number" min="1" max="28" value="${c.diaCargo || 1}"></label>
        </div>
        <label>Cargo del ${nombreInicio()} de ${S.anio.anio}<input name="cargoInicial" inputmode="decimal" value="${id ? (S.anio.cargosIniciales[id] ?? '') : ''}" placeholder="Toda la deuda inicial"></label>
        <p class="ayuda" style="margin:0">Lo que se carga ese día: lo comprado hasta el corte anterior. Si se deja vacío, se carga toda la deuda inicial.</p>
        ${modos.length ? `<label>Pasar a esta tarjeta los gastos de ${S.anio.anio} con forma de pago<select name="moverModo">${opciones([['', 'No pasar ninguno']].concat(modos), '')}</select></label>` : ''}
      </div>
      <div class="acciones">
        ${id ? '<button type="button" class="btn peligro izq" data-accion="borrar">Borrar</button>' : ''}
        <button type="button" class="btn sec" data-accion="cancelar">Cancelar</button>
        <button type="button" class="btn" data-accion="guardar">Guardar</button>
      </div>`, {
      borrar: () => {
        const usada = S.anio.conceptos.some(x => x.cuentaId === id) || S.anio.ingresos.some(x => x.cuentaId === id) || S.anio.extras.some(x => x.cuentaId === id) || S.anio.transferencias.some(x => x.origen === id || x.destino === id);
        if (usada) { alert('Esta cuenta se usa en conceptos, ingresos o extras. Cámbialos de cuenta antes de borrarla.'); return false; }
        const tarjeta = S.catalogo.cuentas.find(x => Calc.esTarjeta(x) && x.pagaDesde === id);
        if (tarjeta) { alert(`Con esta cuenta se paga la tarjeta "${tarjeta.nombre}". Cámbialo antes de borrarla.`); return false; }
        if (!confirm(`¿Borrar la cuenta "${c.nombre}"?`)) return false;
        S.catalogo.cuentas = S.catalogo.cuentas.filter(x => x.id !== id);
        delete S.anio.saldosIniciales[id];
        guardar();
      },
      guardar: d => {
        if (!d.nombre.trim()) { alert('Indica un nombre.'); return false; }
        const saldo = leerImporte(d.saldo, false);
        if (saldo === undefined) return false;
        const esT = d.tipo === 'tarjeta';
        if (esT && !d.pagaDesde) { alert('Indica desde qué cuenta se paga la tarjeta.'); return false; }
        const cargo = esT ? leerImporte(d.cargoInicial, false) : null;
        if (cargo === undefined) return false;
        const obj = id ? c : { id: nuevoId('k') };
        Object.assign(obj, { nombre: d.nombre.trim(), color: d.color });
        if (esT) Object.assign(obj, { tipo: 'tarjeta', pagaDesde: d.pagaDesde, diaCorte: Math.min(31, Math.max(1, Number(d.diaCorte) || 27)), diaCargo: Math.min(28, Math.max(1, Number(d.diaCargo) || 1)) });
        else ['tipo', 'pagaDesde', 'diaCorte', 'diaCargo'].forEach(k => delete obj[k]);
        if (!id) S.catalogo.cuentas.push(obj);
        if (saldo === null) delete S.anio.saldosIniciales[obj.id]; else S.anio.saldosIniciales[obj.id] = saldo;
        if (cargo === null) delete S.anio.cargosIniciales[obj.id]; else S.anio.cargosIniciales[obj.id] = cargo;
        if (esT && d.moverModo) {
          const mov = S.anio.conceptos.filter(x => x.modoPago === d.moverModo && x.cuentaId !== obj.id);
          mov.forEach(x => { x.cuentaId = obj.id; });
          alert(`${mov.length} gastos de ${S.anio.anio} pasados a ${obj.nombre}.`);
        }
        guardar();
      }
    });
    ajustarDlgCuenta();
  }

  /** En el diálogo de cuenta, muestra los datos de tarjeta solo si el tipo es tarjeta. */
  function ajustarDlgCuenta() {
    const sel = dlgForm.querySelector('select[name="tipo"]');
    const caja = dlgForm.querySelector('[data-solo-tarjeta]');
    if (!sel || !caja) return;
    const ajustar = () => { caja.style.display = sel.value === 'tarjeta' ? '' : 'none'; };
    sel.addEventListener('change', ajustar);
    ajustar();
  }

  function dlgTexto(titulo, alGuardar) {
    abrirDialogo(`<h2>${esc(titulo)}</h2><label>Nombre<input name="t"></label>
      <div class="acciones"><button type="button" class="btn sec" data-accion="cancelar">Cancelar</button><button type="button" class="btn" data-accion="guardar">Añadir</button></div>`, {
      guardar: d => { const t = d.t.trim(); if (!t) return false; alGuardar(t); guardar(); }
    });
  }

  // ---------- Eventos ----------
  function conectarEventos() {
    $('#selAnio').addEventListener('change', e => abrirAnio(Number(e.target.value)));
    document.querySelectorAll('[data-vista]').forEach(b => b.addEventListener('click', () => {
      S.vista = b.dataset.vista; localStorage.setItem('ui:vista', S.vista); render();
    }));
    document.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => { S.tab = b.dataset.tab; render(); }));
    $('#fab').addEventListener('click', dlgRapido);
    $('#btnBloquear').addEventListener('click', bloquear);

    const main = $('#main');
    main.addEventListener('click', e => {
      const t = e.target;
      const q = sel => t.closest(sel);
      let el;
      if ((el = q('[data-od]'))) return accionOneDrive(el.dataset.od);
      if ((el = q('[data-pin]'))) return dlgPin(el.dataset.pin);
      if (q('[data-ordenar-dia]') && !t.closest('select')) return alternarOrden();
      if (q('[data-quitar-simulacion]')) {
        if (!confirm('¿Quitar todos los cambios de la simulación y volver a los datos reales?')) return;
        Calc.quitarSimulacion(S.real);
        S.anio = Calc.aplicarSimulacion(S.real);
        return guardar();
      }
      if (q('[data-anadir-traspaso]')) return anadirTraspaso();
      if ((el = q('[data-editar-traspaso]'))) { e.preventDefault(); return dlgTraspaso(el.dataset.editarTraspaso); }
      if (q('[data-quitar-filtros]')) { F.cuentas = []; F.frecs = []; F.estados = []; F.tipos = []; filtroAbierto = null; return guardarFiltros(); }
      if ((el = q('[data-plegar]'))) return alternarPlegado(el.dataset.plegar);
      if ((el = q('[data-editar-concepto]'))) { e.preventDefault(); return dlgConcepto(el.dataset.editarConcepto); }
      if ((el = q('[data-editar-extra]'))) { e.preventDefault(); return dlgExtra(el.dataset.editarExtra); }
      if ((el = q('[data-concepto][data-mes]'))) return dlgCelda(el.dataset.concepto, Number(el.dataset.mes));
      if ((el = q('[data-ingreso][data-mes]'))) return dlgIngresoMes(el.dataset.ingreso, Number(el.dataset.mes));
      if ((el = q('[data-editar-ingreso]'))) return dlgIngreso(el.dataset.editarIngreso);
      if ((el = q('[data-editar-cuenta]'))) return dlgCuenta(el.dataset.editarCuenta);
      if ((el = q('[data-mes-nav]'))) { S.mes = moverMes(S.mes, Number(el.dataset.mesNav)); return render(); }
      if (q('[data-nuevo-concepto]')) return dlgConcepto(null);
      if (q('[data-nuevo-ingreso]')) return dlgIngreso(null);
      if (q('[data-nuevo-extra]')) return dlgExtra(null);
      if (q('[data-nueva-cuenta]')) return dlgCuenta(null);
      if (q('[data-nueva-partida]')) return dlgTexto('Nueva partida', t2 => { if (!S.catalogo.partidas.includes(t2)) S.catalogo.partidas.push(t2); });
      if (q('[data-nuevo-modo]')) return dlgTexto('Nueva forma de pago', t2 => { if (!S.catalogo.modosPago.includes(t2)) S.catalogo.modosPago.push(t2); });
      if ((el = q('[data-quitar-partida]'))) { S.catalogo.partidas.splice(Number(el.dataset.quitarPartida), 1); return guardar(); }
      if ((el = q('[data-quitar-modo]'))) { S.catalogo.modosPago.splice(Number(el.dataset.quitarModo), 1); return guardar(); }
      if (q('[data-crear-anio]')) return crearAnio();
      if (q('[data-banco-importar]')) return importarBanco();
      if (q('[data-banco-cancelar]')) { archivoBanco = null; return render(); }
      if ((el = q('[data-aceptar-mov]'))) return aceptarMov(el.dataset.aceptarMov);
      if (q('[data-aceptar-todas]')) return aceptarTodas();
      if ((el = q('[data-deshacer-mov]'))) { Banco.desasignar(S.anio, el.dataset.deshacerMov); return guardar(); }
      if ((el = q('[data-borrar-regla]'))) { if (!confirm('¿Borrar esta regla?')) return; S.catalogo.reglasBanco = S.catalogo.reglasBanco.filter(r => r.id !== el.dataset.borrarRegla); return guardar(); }
      if ((el = q('[data-descartar-aviso]'))) return descartarAviso(Number(el.dataset.descartarAviso));
      if ((el = q('[data-reactivar-aviso]'))) return reactivarAviso(el.dataset.reactivarAviso);
      if (q('[data-actualizar-arrastre]')) return actualizarArrastre();
      if (q('[data-crear-anterior]')) return crearAnioAnterior();
      if (q('[data-pasar-saldos]')) return pasarSaldos();
      if (q('[data-exportar]')) return exportar();
      if (q('[data-reset]')) return reset();
    });
    // Filtros con casillas: solo uno abierto a la vez; se cierran al pulsar fuera.
    main.addEventListener('toggle', e => {
      if (!e.target.matches || !e.target.matches('details[data-multi-filtro]')) return;
      if (e.target.open) {
        filtroAbierto = e.target.dataset.multiFiltro;
        document.querySelectorAll('details[data-multi-filtro][open]').forEach(d => { if (d !== e.target) d.open = false; });
      } else if (filtroAbierto === e.target.dataset.multiFiltro) filtroAbierto = null;
    }, true);
    document.addEventListener('click', e => {
      if (e.target.closest('details[data-multi-filtro]')) return;
      document.querySelectorAll('details[data-multi-filtro][open]').forEach(d => { d.open = false; });
      filtroAbierto = null;
    });
    document.addEventListener('visibilitychange', comprobarCambios);
    window.addEventListener('focus', comprobarCambios);
    main.addEventListener('input', e => { if (e.target.matches('[data-tr]')) actualizarTraspaso(); });
    main.addEventListener('change', e => {
      if (e.target.matches('[data-importar]')) importar(e.target.files[0]);
      if (e.target.matches('[data-importar-anios]')) importarAnios(e.target.files[0]);
      if (e.target.matches('[data-banco-archivo]')) leerArchivoBanco(e.target.files[0]);
      if (e.target.matches('[data-mes-dia]')) { mesDia = Number(e.target.value); render(); }
      if (e.target.matches('[data-multi]')) cambiarMulti(e.target.dataset.multi, e.target.value, e.target.checked);
      if (e.target.matches('[data-tr]')) actualizarTraspaso();
      if (e.target.matches('[data-pin-min]')) { Bloqueo.minutos = Number(e.target.value); estado('Bloqueo tras ' + e.target.value + ' min sin usar'); }
    });

    // Deslizar para cambiar de mes en el móvil.
    let x0 = null, y0 = null;
    main.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
    main.addEventListener('touchend', e => {
      if (x0 === null || S.tab !== 'meses') return;
      const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
      x0 = null;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        S.mes = moverMes(S.mes, dx < 0 ? 1 : -1);
        render();
      }
    });
  }

  function htmlAnios() {
    const a = S.anio.anio, sig = a + 1, ant = a - 1;
    const partes = [];
    if (ini() > 1) partes.push(`<p>${a} empieza en <b>${MESES[ini() - 1].toLowerCase()}</b>${S.anio.sinHuchas ? ' y no aparta dinero para huchas: solo cuentan los pagos que caen en cada mes' : ''}.</p>`);
    if (S.anios.includes(sig)) {
      partes.push(`<h3>Pasar los saldos a ${sig}</h3>
        <p class="ayuda">Pone como saldo a 1 de enero de ${sig} lo que tenga cada cuenta el 31 de diciembre de ${a}. Antes de cambiar nada, te enseña las cifras.</p>
        <div class="fila-botones" style="margin-bottom:12px"><button type="button" class="btn" data-pasar-saldos>Pasar saldos a 1 de enero de ${sig}</button></div>`);
    } else {
      partes.push(`<h3>Crear ${sig}</h3>
        <p class="ayuda">Copia conceptos e ingresos, y arrastra el saldo de las huchas y de las cuentas a final de año.</p>
        <div class="fila-botones" style="margin-bottom:12px"><button type="button" class="btn" data-crear-anio>Crear ${sig}</button></div>`);
    }
    if (!S.anios.includes(ant) && ini() === 1) {
      const opc = MESES.map((m, i) => `<option value="${i + 1}" ${i === 11 ? 'selected' : ''}>${m}</option>`).join('');
      partes.push(`<h3>Crear ${ant} (empezando a mitad de año)</h3>
        <p class="ayuda">Para empezar a usar la aplicación antes de ${a}. Copia los conceptos e ingresos de ${a}; los meses anteriores al elegido no existen y no se aparta nada para huchas (solo cuentan los pagos que caen en cada mes).</p>
        <div class="fila-botones"><label class="en-linea">Empieza en <select data-mes-anterior>${opc}</select></label>
        <button type="button" class="btn sec" data-crear-anterior>Crear ${ant}</button></div>`);
    }
    return partes.join('');
  }

  async function crearAnioAnterior() {
    const ant = S.anio.anio - 1;
    const inicio = Number(($('[data-mes-anterior]') || {}).value) || 12;
    if (S.anios.includes(ant)) { alert(`${ant} ya existe.`); return; }
    if (!confirm(`¿Crear ${ant} empezando en ${MESES[inicio - 1].toLowerCase()}, con los conceptos e ingresos de ${S.anio.anio}? Después pon en Ajustes el saldo de cada cuenta a 1 de ${MESES[inicio - 1].toLowerCase()}.`)) return;
    try {
      await Storage.guardarAnio(Calc.crearAnioAnterior(S.anio, inicio));
      S.anios = await Storage.aniosDisponibles();
      S.tab = 'ajustes';
      await abrirAnio(ant);
      estado(`${ant} creado`);
    } catch (e) { alert('No se ha podido crear el año: ' + e.message); }
  }

  /** Pasa el saldo de cada cuenta a 31 de diciembre como saldo inicial del año siguiente. */
  /**
   * Diálogo para poner como punto de partida de `destino` lo que `origen` deja a 31 de diciembre:
   * saldos, cargo de las tarjetas y huchas. alGuardar(destino) guarda el año cambiado.
   */
  function dlgArrastre(origen, destino, alGuardar) {
    const a = origen.anio, sig = destino.anio, fecha = a + '-12-31';
    const real = Calc.arrastre(S.catalogo, origen, false), est = Calc.arrastre(S.catalogo, origen, true);
    const pend = S.catalogo.cuentas.reduce((n, c) => n + Calc.saldoEnFecha(S.catalogo, origen, c.id, fecha).pendientes.length, 0);
    const tabla = S.catalogo.cuentas.map(c => `<tr><td>${esc(c.nombre)}</td><td class="num">${fmt(real.saldos[c.id])}</td><td class="num">${fmt(est.saldos[c.id])}</td><td class="num">${fmt(Number(destino.saldosIniciales[c.id]) || 0)}</td></tr>`).join('');
    const huchasR = Object.keys(real.huchas).filter(id => (destino.conceptos || []).some(c => c.id === id));
    const modoAntes = destino.arrastre && destino.arrastre.modo;
    // Pagos de este año aún sin pagar que se pueden traer al siguiente (solo con «Con lo pagado»: con «Estimado» ya se dan por pagados).
    const pendL = Calc.pendientesArrastre(S.catalogo, origen, destino);
    const mesDef = Calc.mesInicio(destino);
    const htmlPend = pendL.length ? `
      <div data-pend-real>
        <h3 style="margin:4px 0 2px;font-size:1rem">Pagos de ${a} sin pagar (${pendL.length})</h3>
        <p class="ayuda" style="margin:0 0 6px">Salen todos los pagos de ${a} sin marcar como pagados. Van marcados los de diciembre; marca también otros que quieras traer (si luego se pagan en ${a}, borra el extra para no contarlos dos veces) y elige el mes en que se pagarán. Entran como extras «pendiente de ${a}»: cuentan en el presupuesto de ese mes y puedes cambiarles el importe y la fecha, o emparejarlos con el extracto.</p>
        <div class="pend-lista">${pendL.map((p, i) => `<div class="pend-fila">
          <label class="check"><input type="checkbox" name="trae_${i}" ${p.mes === 12 ? 'checked' : ''}><span>${esc(p.nombre)}<br><span class="imp">${MESES[p.mes - 1]} de ${a} · ${fmt(p.importe)} € · ${esc(nombreCuenta(p.cuentaId))}</span></span></label>
          <select name="mes_${i}" aria-label="Mes de pago de ${esc(p.nombre)}">${optMeses(mesDef)}</select></div>`).join('')}</div>
      </div>
      <p class="ayuda" data-pend-est style="margin:0;display:none">Con «Estimado» los pagos sin marcar se dan por pagados en el saldo, así que no se traen a ${sig}. Para traerlos, elige «Con lo pagado».</p>` : '';
    abrirDialogo(`
      <h2>Pasar saldos a 1 de enero de ${sig}</h2>
      <table class="lista"><thead><tr><th>Cuenta</th><th class="num">Con lo pagado</th><th class="num">Estimado</th><th class="num">Ahora en ${sig}</th></tr></thead><tbody>${tabla}</tbody></table>
      <p class="ayuda" style="margin:0"><b>Con lo pagado</b>: saldo a 31/12/${a} contando solo los pagos marcados como pagados (como en Tesorería).
        <b>Estimado</b>: contando además los pagos previstos aún sin marcar (como en Simulación).${pend ? ` Quedan <b>${pend}</b> pagos sin marcar como pagados.` : ' Todos los pagos están marcados como pagados.'}
        En las tarjetas se pasa también lo que se cargará el 1 de enero (lo comprado hasta el día de corte de diciembre)${huchasR.length && !destino.sinHuchas ? `, y se pasa el dinero de las ${huchasR.length} huchas` : ''}.</p>
      <label>¿Qué saldos paso?<select name="cual">
        <option value="real" ${(modoAntes || (pend ? 'estimado' : 'real')) === 'real' ? 'selected' : ''}>Con lo pagado</option>
        <option value="estimado" ${(modoAntes || (pend ? 'estimado' : 'real')) === 'estimado' ? 'selected' : ''}>Estimado</option></select></label>
      ${htmlPend}
      <div class="acciones">
        <button type="button" class="btn sec" data-accion="cancelar">Cancelar</button>
        <button type="button" class="btn" data-accion="guardar">Pasar a ${sig}</button>
      </div>`, {
      guardar: async d => {
        const ar = d.cual === 'estimado' ? est : real;
        destino.saldosIniciales = destino.saldosIniciales || {};
        destino.cargosIniciales = destino.cargosIniciales || {};
        destino.huchasIniciales = destino.huchasIniciales || {};
        S.catalogo.cuentas.forEach(c => { destino.saldosIniciales[c.id] = ar.saldos[c.id]; });
        Object.entries(ar.cargos).forEach(([id, v]) => { destino.cargosIniciales[id] = v; });
        if (!destino.sinHuchas) huchasR.forEach(id => { destino.huchasIniciales[id] = ar.huchas[id]; });
        destino.arrastre = { modo: d.cual, fecha: new Date().toISOString() };
        let traidos = 0;
        if (d.cual === 'real') {
          destino.extras = destino.extras || [];
          pendL.forEach((p, i) => {
            if (!d['trae_' + i]) return;
            destino.extras.push(Calc.extraDePendiente(p, origen, destino, d['mes_' + i], nuevoId('x')));
            traidos++;
          });
        }
        destino.historialAvisos = destino.historialAvisos || [];
        destino.historialAvisos.push({ id: nuevoId('a'), clave: 'arrastre', firma: '', estado: 'actualizado', fecha: new Date().toISOString(),
          texto: `Saldos de partida actualizados con los del 31/12/${a} (${d.cual === 'estimado' ? 'estimado' : 'con lo pagado'})${traidos ? `; ${traidos} pago${traidos > 1 ? 's' : ''} pendiente${traidos > 1 ? 's' : ''} de ${a} traído${traidos > 1 ? 's' : ''} como extra${traidos > 1 ? 's' : ''}` : ''}` });
        try {
          await alGuardar(destino);
          estado(`Saldos pasados a 1 de enero de ${sig}`);
        } catch (e) {
          alert('No se han podido guardar los saldos en ' + sig + ': ' + e.message);
          return false;
        }
      }
    });
    // Los pagos pendientes solo se traen con «Con lo pagado»; con «Estimado» se explica por qué no.
    const cual = dlgForm.querySelector('[name="cual"]');
    const ajustarPend = () => {
      const real = cual.value === 'real';
      dlgForm.querySelectorAll('[data-pend-real]').forEach(el => { el.style.display = real ? '' : 'none'; });
      dlgForm.querySelectorAll('[data-pend-est]').forEach(el => { el.style.display = real ? 'none' : ''; });
    };
    cual.addEventListener('change', ajustarPend);
    ajustarPend();
  }

  /** Desde el año anterior: pasa los saldos al año siguiente (que ya existe). */
  async function pasarSaldos() {
    const sig = S.anio.anio + 1;
    let siguiente;
    try { siguiente = await Storage.leerAnio(sig); } catch (e) { alert('No se ha podido leer ' + sig + ': ' + e.message); return; }
    if (!siguiente) { alert(`${sig} no existe.`); return; }
    normalizarAnio(siguiente);
    dlgArrastre(S.anio, siguiente, d => Storage.guardarAnio(d));
  }

  /** Desde el aviso del año siguiente: actualiza el punto de partida con el 31 de diciembre del año anterior. */
  function actualizarArrastre() {
    if (!S.anterior) return;
    dlgArrastre(S.anterior, S.anio, async () => { guardar(); await guardando; });
  }

  async function crearAnio() {
    const sig = S.anio.anio + 1;
    if (S.anios.includes(sig)) { alert(`${sig} ya existe.`); return; }
    if (!confirm(`¿Crear ${sig} a partir de ${S.anio.anio}? Se copiarán conceptos e ingresos y se arrastrarán los saldos de huchas y cuentas.`)) return;
    const nuevo = crearAnioSiguiente(S.catalogo, S.anio);
    await Storage.guardarAnio(nuevo);
    S.anios = await Storage.aniosDisponibles();
    await abrirAnio(sig);
    // Si el año que se deja tiene pagos sin pagar, se ofrece traerlos al nuevo.
    if (S.anterior && Calc.pendientesArrastre(S.catalogo, S.anterior, S.anio).length) actualizarArrastre();
  }

  async function exportar() {
    const datos = await Storage.exportarTodo();
    const blob = new Blob([JSON.stringify(datos, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `presupuesto-copia-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  async function importar(file) {
    if (!file) return;
    try {
      const obj = JSON.parse(await file.text());
      if (!confirm(Storage.enOneDrive() ? 'Esto sustituirá TODOS los datos de OneDrive (también los que ve tu pareja) por los de la copia. ¿Continuar?' : 'Esto sustituirá todos los datos de este navegador por los de la copia. ¿Continuar?')) return;
      await Storage.importarTodo(obj);
      S.catalogo = await Storage.leerCatalogo();
      S.anios = await Storage.aniosDisponibles();
      await abrirAnio(S.anios[S.anios.length - 1]);
      estado('Copia cargada');
    } catch (e) {
      alert('No se ha podido cargar la copia: ' + e.message);
    }
  }

  /**
   * Carga solo los años que contiene una copia (sustituyéndolos) y añade al catálogo las cuentas,
   * partidas y formas de pago que falten. No toca los demás años ni cambia las cuentas que ya existen.
   */
  async function importarAnios(file) {
    if (!file) return;
    try {
      const obj = JSON.parse(await file.text());
      if (!obj || obj.formato !== 'presupuesto-casa' || !obj.archivos) throw new Error('El archivo no es una copia de esta aplicación.');
      const anios = Object.keys(obj.archivos).map(f => /^anio-(\d{4})\.json$/.exec(f)).filter(Boolean).map(m => Number(m[1])).sort();
      if (!anios.length) throw new Error('La copia no contiene ningún año.');
      const cat = obj.archivos['catalogo.json'] || {};
      const nuevas = (cat.cuentas || []).filter(c => !S.catalogo.cuentas.some(x => x.id === c.id));
      const lista = anios.map(a => `${a}${S.anios.includes(a) ? ' (sustituye al actual)' : ' (nuevo)'}`).join(', ');
      const dest = Storage.enOneDrive() ? 'OneDrive (también lo verá tu pareja)' : 'este navegador';
      if (!confirm(`Se cargarán en ${dest} estos años: ${lista}.${nuevas.length ? ' Se añadirán las cuentas: ' + nuevas.map(c => c.nombre).join(', ') + '.' : ''} Los demás años no se tocan. ¿Continuar?`)) return;
      nuevas.forEach(c => S.catalogo.cuentas.push(c));
      (cat.partidas || []).forEach(p => { if (!S.catalogo.partidas.includes(p)) S.catalogo.partidas.push(p); });
      (cat.modosPago || []).forEach(p => { if (!S.catalogo.modosPago.includes(p)) S.catalogo.modosPago.push(p); });
      await Storage.guardarCatalogo(S.catalogo);
      for (const a of anios) await Storage.guardarAnio(obj.archivos[`anio-${a}.json`]);
      S.anios = await Storage.aniosDisponibles();
      await abrirAnio(anios[0]);
      estado('Años cargados: ' + anios.join(', '));
    } catch (e) {
      alert('No se han podido cargar los años: ' + e.message);
    }
  }

  async function reset() {
    if (!confirm('Se borrarán los datos de este navegador y se cargarán los datos de prueba. ¿Continuar?')) return;
    await Storage.borrarTodo();
    localStorage.removeItem('ui:anio');
    location.reload();
  }

  iniciar().catch(e => { document.body.insertAdjacentHTML('beforeend', `<p style="padding:16px;color:#b91c1c">Error al iniciar: ${esc(e.message)}</p>`); });
})();
