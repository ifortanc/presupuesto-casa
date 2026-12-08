/*
 * Lector mínimo de Excel antiguo (.xls, BIFF8) para los extractos de los bancos. Sin dependencias.
 * Xls.leer(arrayBuffer) → filas de la primera hoja: [[celda, ...], ...]. Las celdas son texto o número
 * (las fechas de Excel llegan como número de serie; Xls.fecha(n) las pasa a AAAA-MM-DD).
 */
(function (global) {
  'use strict';

  // ---------- Contenedor CFB (OLE2) ----------
  function cfb(buf) {
    const dv = new DataView(buf), u8 = new Uint8Array(buf);
    const firma = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
    if (!firma.every((b, i) => u8[i] === b)) throw new Error('No es un archivo .xls de Excel.');
    const tam = 1 << dv.getUint16(30, true), tamMini = 1 << dv.getUint16(32, true);
    const nFat = dv.getUint32(44, true), dir0 = dv.getUint32(48, true), corteMini = dv.getUint32(56, true);
    const miniFat0 = dv.getUint32(60, true), nMiniFat = dv.getUint32(64, true);
    let difat = dv.getUint32(68, true), nDifat = dv.getUint32(72, true);
    const off = s => (s + 1) * tam;
    // Sectores de la FAT: 109 en la cabecera y el resto en la cadena DIFAT.
    const sectoresFat = [];
    for (let i = 0; i < 109 && sectoresFat.length < nFat; i++) sectoresFat.push(dv.getUint32(76 + i * 4, true));
    while (nDifat-- > 0 && difat < 0xFFFFFFFA && sectoresFat.length < nFat) {
      for (let i = 0; i < tam / 4 - 1 && sectoresFat.length < nFat; i++) sectoresFat.push(dv.getUint32(off(difat) + i * 4, true));
      difat = dv.getUint32(off(difat) + tam - 4, true);
    }
    const fat = [];
    sectoresFat.forEach(s => { for (let i = 0; i < tam / 4; i++) fat.push(dv.getUint32(off(s) + i * 4, true)); });
    const cadena = (ini, tabla) => { const r = []; for (let s = ini; s < 0xFFFFFFFA && r.length <= tabla.length; s = tabla[s]) r.push(s); return r; };
    const leerCadena = ini => {
      const ss = cadena(ini, fat), out = new Uint8Array(ss.length * tam);
      ss.forEach((s, i) => out.set(u8.subarray(off(s), off(s) + tam), i * tam));
      return out;
    };
    // Directorio
    const dir = leerCadena(dir0), ddv = new DataView(dir.buffer), entradas = [];
    for (let p = 0; p + 128 <= dir.length; p += 128) {
      const lnom = ddv.getUint16(p + 64, true);
      let nombre = '';
      for (let i = 0; i < Math.max(0, lnom / 2 - 1); i++) nombre += String.fromCharCode(ddv.getUint16(p + i * 2, true));
      entradas.push({ nombre, tipo: dir[p + 66], ini: ddv.getUint32(p + 116, true), tam: ddv.getUint32(p + 120, true) });
    }
    const raiz = entradas.find(e => e.tipo === 5);
    const ent = entradas.find(e => e.tipo === 2 && /^(Workbook|Book)$/i.test(e.nombre));
    if (!ent) throw new Error('El archivo .xls no tiene libro de Excel.');
    if (ent.tam >= corteMini) return leerCadena(ent.ini).subarray(0, ent.tam);
    // Flujo pequeño: está en el «mini stream» del directorio raíz.
    const mini = leerCadena(raiz.ini), mfBytes = nMiniFat ? leerCadena(miniFat0) : new Uint8Array(0);
    const mdv = new DataView(mfBytes.buffer), miniFat = [];
    for (let i = 0; i + 4 <= mfBytes.length; i += 4) miniFat.push(mdv.getUint32(i, true));
    const ss = cadena(ent.ini, miniFat), out = new Uint8Array(ss.length * tamMini);
    ss.forEach((s, i) => out.set(mini.subarray(s * tamMini, (s + 1) * tamMini), i * tamMini));
    return out.subarray(0, ent.tam);
  }

  // ---------- Registros BIFF8 ----------
  function rk(v) {
    let n = (v & 2) ? (v >> 2) : (() => { const b = new DataView(new ArrayBuffer(8)); b.setUint32(4, v & 0xFFFFFFFC, true); return b.getFloat64(0, true); })();
    return (v & 1) ? n / 100 : n;
  }

  function leer(buf) {
    const wb = cfb(buf), dv = new DataView(wb.buffer, wb.byteOffset, wb.byteLength);
    // Recorre los registros juntando los CONTINUE con su registro.
    const regs = [];
    for (let p = 0; p + 4 <= wb.length;) {
      const tipo = dv.getUint16(p, true), lon = dv.getUint16(p + 2, true);
      const datos = wb.subarray(p + 4, p + 4 + lon);
      if (tipo === 0x003C && regs.length) regs[regs.length - 1].trozos.push(datos);
      else regs.push({ tipo, trozos: [datos] });
      p += 4 + lon;
    }
    const sst = [];
    const filas = [];
    const poner = (f, c, v) => { (filas[f] = filas[f] || [])[c] = v; };
    let hojas = 0, enHoja = false, pendienteFormula = null;

    for (const r of regs) {
      const d = r.trozos[0], v = new DataView(d.buffer, d.byteOffset, d.byteLength);
      if (r.tipo === 0x0809) { // BOF
        const t = v.getUint16(2, true);
        if (t === 0x0010) { hojas++; enHoja = hojas === 1; } // solo la primera hoja
        continue;
      }
      if (r.tipo === 0x00FC) { leerSST(r.trozos, sst); continue; }
      if (!enHoja) continue;
      if (r.tipo === 0x000A) { enHoja = false; continue; } // EOF de la hoja
      const f = v.byteLength >= 4 ? v.getUint16(0, true) : 0, c = v.byteLength >= 4 ? v.getUint16(2, true) : 0;
      switch (r.tipo) {
        case 0x00FD: poner(f, c, sst[v.getUint32(6, true)] ?? ''); break; // LABELSST
        case 0x0203: poner(f, c, v.getFloat64(6, true)); break; // NUMBER
        case 0x027E: poner(f, c, rk(v.getUint32(6, true))); break; // RK
        case 0x00BD: { // MULRK
          const ultima = v.getUint16(d.length - 2, true);
          for (let k = 0; c + k <= ultima; k++) poner(f, c + k, rk(v.getUint32(4 + k * 6 + 2, true)));
          break;
        }
        case 0x0204: { // LABEL
          const n = v.getUint16(6, true), alto = d[8] & 1;
          poner(f, c, texto(d, 9, n, alto)); break;
        }
        case 0x0006: { // FORMULA: resultado numérico o texto en el registro STRING siguiente
          if (v.getUint16(12, true) === 0xFFFF) {
            if (d[6] === 0) pendienteFormula = [f, c];
            else if (d[6] === 1) poner(f, c, !!d[8]);
          } else poner(f, c, v.getFloat64(6, true));
          break;
        }
        case 0x0207: if (pendienteFormula) { const n = v.getUint16(0, true); poner(pendienteFormula[0], pendienteFormula[1], texto(d, 3, n, d[2] & 1)); pendienteFormula = null; } break;
      }
    }
    return Array.from(filas, fl => Array.from(fl || [], x => x === undefined ? '' : x));
  }

  function texto(u8, p, n, alto) {
    let s = '';
    for (let i = 0; i < n; i++) s += String.fromCharCode(alto ? u8[p + i * 2] | (u8[p + i * 2 + 1] << 8) : u8[p + i]);
    return s;
  }

  /** Tabla de cadenas compartidas (SST), que puede venir partida en varios CONTINUE. */
  function leerSST(trozos, sst) {
    let t = 0, p = 8; // salta total y únicas
    const total = new DataView(trozos[0].buffer, trozos[0].byteOffset, trozos[0].byteLength).getUint32(4, true);
    const byte = () => { if (p >= trozos[t].length) { t++; p = 0; } return trozos[t][p++]; };
    const u16 = () => byte() | (byte() << 8);
    const u32 = () => (u16() | (u16() << 16)) >>> 0;
    for (let k = 0; k < total && t < trozos.length; k++) {
      const n = u16(), flags = byte();
      let alto = flags & 1;
      const rich = flags & 8 ? u16() : 0, ext = flags & 4 ? u32() : 0;
      let s = '';
      for (let i = 0; i < n; i++) {
        if (p >= trozos[t].length) { t++; p = 0; alto = trozos[t][p++] & 1; } // al partirse el texto se repite el byte de opciones
        s += String.fromCharCode(alto ? u16() : byte());
      }
      for (let i = 0; i < rich * 4 + ext; i++) byte();
      sst.push(s);
    }
  }

  /** Número de serie de fecha de Excel → AAAA-MM-DD. */
  function fecha(n) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(Number(n)) * 86400000);
    return d.toISOString().slice(0, 10);
  }

  global.Xls = { leer, fecha };
})(typeof window !== 'undefined' ? window : globalThis);
