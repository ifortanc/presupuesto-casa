/*
 * Inicio de sesión con cuenta Microsoft personal (OAuth 2.0, código de autorización con PKCE).
 * La página se registra en Microsoft como "aplicación de página única" (SPA): no hay secretos.
 */
(function (global) {
  'use strict';

  const AUTORIDAD = 'https://login.microsoftonline.com/consumers/oauth2/v2.0';
  const AMBITOS = 'Files.ReadWrite.All User.Read offline_access';
  const CLAVE = 'auth:tokens';

  const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const aleatorio = n => b64url(crypto.getRandomValues(new Uint8Array(n)));
  const redirectUri = () => location.origin + location.pathname.replace(/index\.html$/, '');

  function leerTokens() {
    try { return JSON.parse(localStorage.getItem(CLAVE)); } catch { return null; }
  }
  function guardarTokens(r) {
    const t = {
      access: r.access_token,
      refresh: r.refresh_token || (leerTokens() || {}).refresh,
      expira: Date.now() + (Number(r.expires_in) || 3600) * 1000
    };
    localStorage.setItem(CLAVE, JSON.stringify(t));
    return t;
  }

  async function pedirToken(params) {
    const body = new URLSearchParams(Object.assign({ client_id: CONFIG.clientId, scope: AMBITOS }, params));
    const res = await fetch(AUTORIDAD + '/token', { method: 'POST', body });
    const j = await res.json();
    if (!res.ok) throw new Error(j.error_description || j.error || 'Error al obtener el token');
    return guardarTokens(j);
  }

  const Auth = {
    configurado: () => !!(global.CONFIG && CONFIG.clientId),
    /** El inicio de sesión solo funciona si la página se abre desde una dirección web (no como archivo). */
    disponible: () => location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1',
    conectado: () => !!(leerTokens() || {}).refresh,

    /**
     * Va a la página de Microsoft para iniciar sesión. Con elegirCuenta pide escoger cuenta;
     * si no, Microsoft suele devolver al usuario enseguida si ya tiene la sesión abierta.
     */
    async entrar(elegirCuenta = false) {
      const verifier = aleatorio(48);
      const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
      const state = aleatorio(16);
      // Se guarda también la vista en la que estaba, para volver a ella.
      sessionStorage.setItem('auth:pkce', JSON.stringify({ verifier, state, volver: location.search }));
      const q = new URLSearchParams({
        client_id: CONFIG.clientId, response_type: 'code', redirect_uri: redirectUri(), response_mode: 'query',
        scope: AMBITOS, state, code_challenge: challenge, code_challenge_method: 'S256'
      });
      // 'login' obliga a escribir la contraseña aunque la sesión de Microsoft siga abierta (para quitar el PIN).
      if (elegirCuenta) q.set('prompt', elegirCuenta === 'login' ? 'login' : 'select_account');
      location.assign(AUTORIDAD + '/authorize?' + q);
    },

    /** Procesa la vuelta desde la página de Microsoft. Devuelve true si se acaba de iniciar sesión. */
    async manejarRetorno() {
      const q = new URLSearchParams(location.search);
      if (!q.has('code') && !q.has('error')) return false;
      const limpiar = () => history.replaceState(null, '', redirectUri());
      if (q.has('error')) { limpiar(); throw new Error(q.get('error_description') || q.get('error')); }
      const guardado = JSON.parse(sessionStorage.getItem('auth:pkce') || '{}');
      sessionStorage.removeItem('auth:pkce');
      if (!guardado.state || guardado.state !== q.get('state')) { limpiar(); throw new Error('Respuesta de inicio de sesión no válida. Vuelve a intentarlo.'); }
      await pedirToken({ grant_type: 'authorization_code', code: q.get('code'), redirect_uri: redirectUri(), code_verifier: guardado.verifier });
      history.replaceState(null, '', redirectUri() + (guardado.volver || ''));
      return true;
    },

    /** Devuelve un token de acceso válido, renovándolo si hace falta. null si hay que volver a entrar. */
    async token(forzar = false) {
      const t = leerTokens();
      if (!t || !t.refresh) return null;
      if (!forzar && t.access && t.expira - Date.now() > 60000) return t.access;
      try {
        return (await pedirToken({ grant_type: 'refresh_token', refresh_token: t.refresh })).access;
      } catch (e) {
        localStorage.removeItem(CLAVE);
        return null;
      }
    },

    salir() { localStorage.removeItem(CLAVE); }
  };

  global.Auth = Auth;
})(window);
