// Sessões ficam nesta aba. Somente a API configurada recebe o token.
(() => {
  const API = String(window.PP_CONFIG.apiUrl).replace(/\/$/,'');
  const store = 'pp_session_v4';
  const nativeFetch = window.fetch.bind(window);
  let pending = null;
  function current() {
    try {
      const s = JSON.parse(sessionStorage.getItem(store) || 'null');
      if (s && s.expires > Date.now() && ['admin','operator'].includes(s.role)) return s;
    } catch {}
    return null;
  }
  function hasSession(role) {
    const s = current();
    return !!s && (s.role === 'admin' || role === 'operator');
  }
  async function login(password, role) {
    const r = await nativeFetch(API+'/login', {method:'POST',
      headers:{'Content-Type':'application/json'}, body:JSON.stringify({password,role})});
    const data = await r.json();
    if (!r.ok || !data.token) throw Error(data.error || 'Falha no acesso.');
    sessionStorage.setItem(store, JSON.stringify({token:data.token,role:data.role,expires:Date.now()+data.expiresIn*1000}));
    return data.role;
  }
  function logout() { sessionStorage.removeItem(store); }
  function requireRole(role = 'operator') {
    if (hasSession(role)) return Promise.resolve();
    if (pending) return pending.then(() => requireRole(role));
    pending = new Promise((resolve,reject) => {
      const overlay = document.createElement('div');
      overlay.setAttribute('role','dialog'); overlay.setAttribute('aria-modal','true');
      overlay.setAttribute('aria-label','Acesso ao Photo Print');
      overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:rgba(8,15,24,.94);display:grid;place-items:center;padding:20px;color:#f4f7fa;font:16px system-ui,sans-serif';
      const form = document.createElement('form');
      form.style.cssText = 'width:min(100%,380px);background:#182331;border:1px solid #405368;border-radius:18px;padding:24px;display:grid;gap:14px;box-sizing:border-box';
      form.innerHTML = '<strong style="font-size:23px">Photo Print</strong><label for="pp-password"></label><input id="pp-password" type="password" autocomplete="current-password" required style="padding:13px;border:1px solid #607389;border-radius:9px;background:#101923;color:white;font:inherit"><button type="submit" style="background:#7ce3cf;color:#10241f;padding:13px;border:0;border-radius:9px;font:inherit;font-weight:700;cursor:pointer">Entrar</button><p role="alert" style="margin:0;color:#ffb7ad;font-size:14px"></p>';
      form.querySelector('label').textContent = role === 'admin' ? 'Senha de administrador' : 'Senha de operador';
      overlay.appendChild(form); document.body.appendChild(overlay);
      const input = form.querySelector('input'), button = form.querySelector('button'), msg = form.querySelector('p');
      input.focus();
      form.addEventListener('submit',async e => {
        e.preventDefault(); button.disabled = true; msg.textContent = '';
        try { await login(input.value,role); overlay.remove(); resolve(); }
        catch (err) { msg.textContent = err.message || 'Sem conexão com o servidor.'; input.select(); }
        finally { button.disabled = false; }
      });
    }).finally(() => { pending = null; });
    return pending;
  }
  async function ppFetch(input, init = {}) {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    if (url.origin !== new URL(API).origin) return nativeFetch(input,init);
    const admin = /^\/(eventos|criar-evento|atualizar-evento|deletar-evento|set-config|upload-moldura)(\/|$)/.test(url.pathname)
      || (url.pathname === '/photo' && (init.method || 'GET').toUpperCase() === 'DELETE');
    const role = admin ? 'admin' : 'operator';
    const make = () => {
      const headers = new Headers(init.headers || (typeof input !== 'string' ? input.headers : undefined));
      const s = current();
      if (s) headers.set('Authorization','Bearer '+s.token);
      return nativeFetch(input,{...init,headers});
    };
    if (admin && !hasSession('admin')) await requireRole('admin');
    let r = await make();
    if (r.status === 401 || (r.status === 403 && admin && !hasSession('admin'))) {
      logout(); await requireRole(role); r = await make();
    }
    if (!r.ok) {
      let message = 'Erro HTTP '+r.status;
      try { const j = await r.clone().json(); message = j.error || message; } catch {}
      throw Error(message);
    }
    return r;
  }
  function photoExpiring(url) {
    try {
      const token = new URL(url).searchParams.get('token');
      const part = token.split('.')[0].replace(/-/g,'+').replace(/_/g,'/');
      return JSON.parse(atob(part)).exp * 1000 < Date.now() + 300000;
    } catch { return true; }
  }
  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }
  window.PP = { API, login, logout, hasSession, requireRole, fetch:ppFetch, photoExpiring, escapeHtml };
  document.addEventListener('DOMContentLoaded',() => {
    const role = document.body.dataset.ppRole;
    if (role) requireRole(role);
  });
})();
