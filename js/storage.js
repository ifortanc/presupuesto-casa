/*
 * Almacenamiento por "archivos" JSON: catalogo.json y anio-AAAA.json.
 * Ahora se guarda en el navegador (localStorage). En la fase OneDrive se añadirá
 * otro adaptador con la misma interfaz: listar(), leer(nombre), escribir(nombre, datos).
 */
(function (global) {
  'use strict';

  const PREFIJO = 'presupuesto:';

  const Local = {
    nombre: 'Este navegador',
    async listar() {
      const r = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k.startsWith(PREFIJO)) r.push(k.slice(PREFIJO.length));
      }
      return r.sort();
    },
    async leer(nombre) {
      const t = localStorage.getItem(PREFIJO + nombre);
      return t ? JSON.parse(t) : null;
    },
    async escribir(nombre, datos) {
      localStorage.setItem(PREFIJO + nombre, JSON.stringify(datos));
    },
    async borrar(nombre) {
      localStorage.removeItem(PREFIJO + nombre);
    }
  };

  const Storage = {
    backend: Local,
    Local,
    /** Dónde se guardan los datos en este dispositivo: 'local' (este navegador) u 'onedrive'. */
    get almacen() { return localStorage.getItem('almacen') === 'onedrive' ? 'onedrive' : 'local'; },
    set almacen(v) { localStorage.setItem('almacen', v); },
    enOneDrive() { return this.backend !== Local; },
    async aniosDisponibles() {
      const files = await this.backend.listar();
      return files.map(f => /^anio-(\d{4})\.json$/.exec(f)).filter(Boolean).map(m => Number(m[1])).sort();
    },
    leerCatalogo() { return this.backend.leer('catalogo.json'); },
    guardarCatalogo(c) { return this.backend.escribir('catalogo.json', c); },
    leerAnio(a) { return this.backend.leer(`anio-${a}.json`); },
    guardarAnio(d) { return this.backend.escribir(`anio-${d.anio}.json`, d); },

    /** Exporta todo a un único objeto (para descargar como copia). */
    async exportarTodo() {
      const files = await this.backend.listar();
      const out = { formato: 'presupuesto-casa', version: 1, exportado: new Date().toISOString(), archivos: {} };
      for (const f of files) out.archivos[f] = await this.backend.leer(f);
      return out;
    },
    async importarTodo(obj) {
      if (!obj || obj.formato !== 'presupuesto-casa' || !obj.archivos) throw new Error('El archivo no es una copia de esta aplicación.');
      for (const f of await this.backend.listar()) await this.backend.borrar(f);
      for (const [f, d] of Object.entries(obj.archivos)) await this.backend.escribir(f, d);
    },
    async borrarTodo() {
      for (const f of await this.backend.listar()) await this.backend.borrar(f);
    }
  };

  global.Storage = Storage;
})(window);
