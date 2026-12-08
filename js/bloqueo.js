/*
 * Bloqueo con PIN en cada dispositivo.
 * El PIN no se guarda: se guarda una huella (PBKDF2-SHA-256 con sal aleatoria) para comprobarlo.
 * Protege frente a quien coja el móvil u ordenador con la sesión abierta; los datos los protege OneDrive.
 */
(function (global) {
  'use strict';

  const K = { hash: 'pin:hash', sal: 'pin:sal', min: 'pin:minutos', fallos: 'pin:fallos', espera: 'pin:espera' };
  const MAX_FALLOS = 10;
  const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));

  async function huella(pin, salB64) {
    const sal = Uint8Array.from(atob(salB64), c => c.charCodeAt(0));
    const clave = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
    return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: sal, iterations: 200000 }, clave, 256));
  }

  let ultimaActividad = Date.now();
  let pendiente = null; // promesa del desbloqueo en curso

  const Bloqueo = {
    MAX_FALLOS,
    disponible: () => !!(global.crypto && crypto.subtle),
    activo: () => !!localStorage.getItem(K.hash),
    bloqueado: () => !!pendiente,
    valido: pin => /^\d{4,12}$/.test(pin || ''),
    get minutos() { return Number(localStorage.getItem(K.min)) || 5; },
    set minutos(v) { localStorage.setItem(K.min, String(v)); },

    async fijar(pin) {
      const sal = b64(crypto.getRandomValues(new Uint8Array(16)));
      localStorage.setItem(K.sal, sal);
      localStorage.setItem(K.hash, await huella(pin, sal));
      localStorage.removeItem(K.fallos); localStorage.removeItem(K.espera);
    },
    quitar() { Object.values(K).forEach(k => { if (k !== K.min) localStorage.removeItem(k); }); },
    async comprobar(pin) {
      const sal = localStorage.getItem(K.sal);
      return !!sal && (await huella(pin, sal)) === localStorage.getItem(K.hash);
    },

    /**
     * Muestra la pantalla de bloqueo y espera a que se escriba el PIN correcto.
     * opciones.alOlvidar(forzado): "He olvidado el PIN" o demasiados fallos.
     */
    pedir(opciones = {}) {
      if (!this.activo()) return Promise.resolve();
      if (pendiente) return pendiente;
      document.body.classList.add('bloqueado');
      pendiente = new Promise(resolve => {
        const div = document.createElement('div');
        div.id = 'bloqueo';
        div.innerHTML = `<form class="caja-bloqueo" autocomplete="off">
          <div class="candado" aria-hidden="true">🔒</div>
          <h2>Presupuesto bloqueado</h2>
          <p>Escribe tu PIN para continuar.</p>
          <input type="password" inputmode="numeric" maxlength="12" aria-label="PIN" autocomplete="off">
          <p class="error" aria-live="polite"></p>
          <button class="btn" type="submit">Desbloquear</button>
          <button class="enlace" type="button" data-olvido>He olvidado el PIN</button>
        </form>`;
        document.body.appendChild(div);
        const form = div.querySelector('form'), input = div.querySelector('input'), error = div.querySelector('.error');
        setTimeout(() => input.focus(), 50);

        form.addEventListener('submit', async e => {
          e.preventDefault();
          const espera = Number(localStorage.getItem(K.espera)) || 0;
          if (Date.now() < espera) { error.textContent = `Demasiados intentos. Espera ${Math.ceil((espera - Date.now()) / 1000)} s.`; return; }
          if (await this.comprobar(input.value)) {
            localStorage.removeItem(K.fallos); localStorage.removeItem(K.espera);
            div.remove(); document.body.classList.remove('bloqueado');
            pendiente = null; ultimaActividad = Date.now();
            resolve();
            return;
          }
          const fallos = (Number(localStorage.getItem(K.fallos)) || 0) + 1;
          localStorage.setItem(K.fallos, String(fallos));
          input.value = '';
          if (fallos >= MAX_FALLOS && opciones.alOlvidar) {
            error.textContent = 'Demasiados intentos fallidos.';
            opciones.alOlvidar(true);
            return;
          }
          if (fallos >= 5) {
            const s = 30 * (fallos - 4);
            localStorage.setItem(K.espera, String(Date.now() + s * 1000));
            error.textContent = `PIN incorrecto. Espera ${s} s antes de volver a intentarlo (${fallos} de ${MAX_FALLOS} intentos).`;
          } else {
            error.textContent = 'PIN incorrecto.';
          }
          input.focus();
        });
        div.querySelector('[data-olvido]').addEventListener('click', () => { if (opciones.alOlvidar) opciones.alOlvidar(false); });
      });
      return pendiente;
    },

    /** Vuelve a pedir el PIN tras unos minutos sin usar la aplicación (también si ha estado en segundo plano). */
    vigilar(alBloquear) {
      const marca = () => { if (!pendiente) ultimaActividad = Date.now(); };
      ['pointerdown', 'keydown', 'touchstart', 'wheel'].forEach(ev => document.addEventListener(ev, marca, { passive: true, capture: true }));
      const revisar = () => {
        if (this.activo() && !pendiente && Date.now() - ultimaActividad > this.minutos * 60000) alBloquear();
      };
      setInterval(revisar, 15000);
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') revisar(); });
      global.addEventListener('focus', revisar);
    }
  };

  global.Bloqueo = Bloqueo;
})(window);
