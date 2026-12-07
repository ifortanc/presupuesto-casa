/*
 * Almacenamiento en una carpeta de OneDrive mediante Microsoft Graph.
 * Misma interfaz que el adaptador local: listar(), leer(nombre), escribir(nombre, datos), borrar(nombre).
 * Usa el eTag de cada archivo para no pisar cambios hechos desde otro dispositivo.
 */
(function (global) {
  'use strict';

  const GRAPH = 'https://graph.microsoft.com/v1.0';
  const CLAVE_CARPETA = 'od:carpeta';

  class Conflicto extends Error {
    constructor(nombre) { super(`"${nombre}" ha cambiado en OneDrive desde la última vez que se leyó.`); this.name = 'Conflicto'; }
  }
  class SinSesion extends Error {
    constructor() { super('Hay que volver a iniciar sesión con Microsoft.'); this.name = 'SinSesion'; }
  }

  async function api(ruta, opts = {}, reintento = true) {
    const token = await Auth.token();
    if (!token) throw new SinSesion();
    const res = await fetch(ruta.startsWith('http') ? ruta : GRAPH + ruta, Object.assign({}, opts, {
      headers: Object.assign({ Authorization: 'Bearer ' + token }, opts.headers || {})
    }));
    if (res.status === 401 && reintento) {
      if (!(await Auth.token(true))) throw new SinSesion();
      return api(ruta, opts, false);
    }
    return res;
  }

  async function error(res) {
    let m = `${res.status}`;
    try { const j = await res.json(); m = (j.error && (j.error.message || j.error.code)) || m; } catch { }
    return new Error('OneDrive: ' + m);
  }

  const enc = n => n.split('/').map(encodeURIComponent).join('/');

  const OneDrive = {
    nombre: 'OneDrive',
    etags: {},
    ultimo: {},
    Conflicto, SinSesion,

    get carpeta() {
      try { return JSON.parse(localStorage.getItem(CLAVE_CARPETA)); } catch { return null; }
    },
    set carpeta(c) {
      if (c) localStorage.setItem(CLAVE_CARPETA, JSON.stringify(c)); else localStorage.removeItem(CLAVE_CARPETA);
      this.etags = {}; this.ultimo = {};
    },
    base() {
      const c = this.carpeta;
      if (!c) throw new Error('No hay carpeta de OneDrive elegida.');
      return `/drives/${c.driveId}/items/${c.itemId}`;
    },

    async yo() {
      const res = await api('/me?$select=displayName,userPrincipalName');
      if (!res.ok) throw await error(res);
      return res.json();
    },

    /** Usa (o crea) una carpeta propia en la raíz del OneDrive. */
    async usarCarpetaPropia(nombre) {
      let res = await api('/me/drive/root:/' + enc(nombre));
      if (res.status === 404) {
        res = await api('/me/drive/root/children', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: nombre, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' })
        });
      }
      if (!res.ok) throw await error(res);
      const it = await res.json();
      this.carpeta = { driveId: it.parentReference.driveId, itemId: it.id, nombre: it.name, propia: true };
      return this.carpeta;
    },

    /** Usa una carpeta que otra persona ha compartido, a partir del enlace para compartir. */
    async usarCarpetaCompartida(enlace) {
      const id = 'u!' + btoa(unescape(encodeURIComponent(enlace.trim()))).replace(/=+$/, '').replace(/\//g, '_').replace(/\+/g, '-');
      const res = await api(`/shares/${id}/driveItem`);
      if (!res.ok) throw await error(res);
      const it = await res.json();
      if (!it.folder) throw new Error('El enlace no es de una carpeta.');
      this.carpeta = { driveId: it.parentReference.driveId, itemId: it.id, nombre: it.name, propia: false };
      return this.carpeta;
    },

    async listar() {
      const res = await api(this.base() + '/children?$select=name,eTag,file&$top=500');
      if (!res.ok) throw await error(res);
      const j = await res.json();
      return j.value.filter(x => x.file && x.name.endsWith('.json')).map(x => x.name).sort();
    },

    async metadatos(nombre) {
      const res = await api(`${this.base()}:/${enc(nombre)}`);
      if (res.status === 404) return null;
      if (!res.ok) throw await error(res);
      return res.json();
    },

    async leer(nombre) {
      const m = await this.metadatos(nombre);
      if (!m) { delete this.etags[nombre]; return null; }
      const res = await fetch(m['@microsoft.graph.downloadUrl'], { cache: 'no-store' });
      if (!res.ok) throw new Error('OneDrive: no se pudo descargar ' + nombre);
      const texto = await res.text();
      this.etags[nombre] = m.eTag;
      this.ultimo[nombre] = texto;
      return JSON.parse(texto);
    },

    async escribir(nombre, datos) {
      const texto = JSON.stringify(datos, null, 1);
      if (this.ultimo[nombre] === texto) return;
      const headers = { 'Content-Type': 'application/json' };
      if (this.etags[nombre]) headers['If-Match'] = this.etags[nombre];
      const res = await api(`${this.base()}:/${enc(nombre)}:/content`, { method: 'PUT', headers, body: texto });
      if (res.status === 412) throw new Conflicto(nombre);
      if (!res.ok) throw await error(res);
      const it = await res.json();
      this.etags[nombre] = it.eTag;
      this.ultimo[nombre] = texto;
    },

    async borrar(nombre) {
      const res = await api(`${this.base()}:/${enc(nombre)}`, { method: 'DELETE' });
      if (!res.ok && res.status !== 404) throw await error(res);
      delete this.etags[nombre]; delete this.ultimo[nombre];
    },

    /** ¿Ha cambiado alguno de estos archivos en OneDrive desde que se leyó? */
    async hayCambios(nombres) {
      for (const n of nombres) {
        const m = await this.metadatos(n);
        if (m && this.etags[n] && m.eTag !== this.etags[n]) return true;
      }
      return false;
    },

    /** Guarda una copia en la subcarpeta "copias" (sin control de eTag; se sobrescribe la del mismo día). */
    async guardarCopia(nombre, datos) {
      const res = await api(`${this.base()}:/copias/${enc(nombre)}:/content`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos)
      });
      if (!res.ok) throw await error(res);
    }
  };

  global.OneDrive = OneDrive;
})(window);
