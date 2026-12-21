const CACHE='umdat-app-v5';
/* لا نحمّل hadiths.json (365KB) مسبقاً لكل زائر؛ يُخزَّن عند أول فتح لقسم التسميع فقط */
const FILES=['./','./index.html','./manifest.webmanifest','./tasmee.js'];
self.addEventListener('install',e=>{self.skipWaiting();e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES)))});
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  const url=new URL(e.request.url);
  /* لا نتدخل في طلبات Supabase أو أي خدمة خارجية، ولا في غير GET */
  if(e.request.method!=='GET'||url.origin!==location.origin)return;
  const isStatic=/\.(js|json|webmanifest)$/.test(url.pathname);
  if(isStatic){
    /* ملفات ثابتة: من الكاش أولاً ثم الشبكة، مع تحديث الكاش في الخلفية */
    e.respondWith(caches.match(e.request).then(hit=>{
      const net=fetch(e.request).then(r=>{if(r.ok){const copy=r.clone();caches.open(CACHE).then(c=>c.put(e.request,copy))}return r}).catch(()=>hit);
      return hit||net;
    }));
  }else{
    /* الصفحات: الشبكة أولاً حتى يصل التحديث، والكاش عند انقطاع الاتصال */
    e.respondWith(fetch(e.request).then(r=>{if(r.ok){const copy=r.clone();caches.open(CACHE).then(c=>c.put(e.request,copy))}return r}).catch(()=>caches.match(e.request)));
  }
});
self.addEventListener('notificationclick',e=>{e.notification.close();e.waitUntil(clients.matchAll({type:'window'}).then(list=>{for(let c of list){if('focus'in c)return c.focus()}if(clients.openWindow)return clients.openWindow('./')}))});
