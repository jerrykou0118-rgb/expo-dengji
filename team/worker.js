const cacheName='victor-expo-shell-20261207-3';
const assets=['./','./index.html','./api-origin.js','./team.js','./icon.png'];
const urls=new Set(assets.map(a=>new URL(a,self.registration.scope).href));
self.addEventListener('install',e=>e.waitUntil(caches.open(cacheName).then(c=>c.addAll(assets))));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('victor-expo-shell-')&&k!==cacheName).map(k=>caches.delete(k))))));
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET'||!urls.has(e.request.url)||e.request.url.endsWith('/api-origin.js'))return;
  e.respondWith(caches.open(cacheName).then(async c=>(await c.match(e.request))||fetch(e.request)));
});
