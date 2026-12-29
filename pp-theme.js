// Preferência compartilhada entre as telas da mesma origem.
(() => {
  const key = 'pp_aparencia_v1', choices = ['padrao','claro','escuro','sistema'];
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  function read() {
    try { const v=localStorage.getItem(key); return choices.includes(v) ? v : 'padrao'; }
    catch { return 'padrao'; }
  }
  let choice = read();
  let originalThemeColor = null;
  function apply() {
    const palette = choice === 'sistema' ? (media.matches ? 'escuro' : 'claro') : choice;
    document.documentElement.dataset.ppPalette = palette;
    document.documentElement.dataset.ppTheme = choice;
    document.querySelectorAll('[data-pp-theme-select]').forEach(s => { s.value=choice; });
    const meta=document.querySelector('meta[name="theme-color"]');
    if (meta) {
      if (originalThemeColor === null) originalThemeColor = meta.content;
      meta.content = palette==='claro' ? '#f3f6fa' : originalThemeColor;
    }
  }
  function select(v) {
    if (!choices.includes(v)) return;
    choice=v;
    try { localStorage.setItem(key,v); } catch {}
    apply();
  }
  apply();
  const onSchemeChange = () => { if (choice==='sistema') apply(); };
  if (media.addEventListener) media.addEventListener('change',onSchemeChange);
  else if (media.addListener) media.addListener(onSchemeChange);
  window.addEventListener('storage',e => { if (e.key===key || e.key===null) { choice=read(); apply(); } });
  document.addEventListener('DOMContentLoaded',() => {
    document.querySelectorAll('[data-pp-theme-select]').forEach(s => {
      s.value=choice; s.addEventListener('change',()=>select(s.value));
    });
    apply();
  });
  window.PPTheme = { select, get:()=>choice };
})();
