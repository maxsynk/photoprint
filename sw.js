const CACHE = 'photoprint-v5-aparencia';
const PAGES = ['index.html','painel.html','galeria.html','celular.html','quiosque.html','telao.html','webcam.html','botoeira.html','compartilhar.html'];
const MODULES = ['hub','painel','galeria','celular','quiosque','telao','webcam','botoeira'];
const FILES = [...PAGES,'style.css','pp-responsive.css','pp-theme.css','pp-theme.js','pp-config.js','pp-auth.js','pp-layout.js','install.js',
  'vendor/qrcode.min.js','manifest.json','icon-192.png','icons/icon-192.png','icons/icon-512.png','icons/icon-maskable-512.png',
  ...MODULES.map(m=>'manifest-'+m+'.json'), ...MODULES.map(m=>'assets/icones/'+m+'.svg'),
  ...MODULES.flatMap(m=>[192,512].map(n=>'icon-'+m+'-'+n+'.png'))];
const urls = new Set(FILES.map(f=>new URL(f,self.registration.scope).href));
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c=>c.addAll([...urls])).then(()=>self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('photoprint-') && k!==CACHE)
    .map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Nunca armazenar respostas da API ou URLs com tokens.
  const clean = url.origin + url.pathname;
  if (!urls.has(clean)) return;
  e.respondWith(fetch(req).then(res=>{
    if (res.ok && !url.search) {
      const copy = res.clone();
      e.waitUntil(caches.open(CACHE).then(c=>c.put(clean,copy)));
    }
    return res;
  }).catch(()=>caches.open(CACHE).then(c=>c.match(clean)).then(r=>r || Response.error())));
});
