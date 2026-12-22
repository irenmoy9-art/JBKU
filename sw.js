const version='jbku-v5.2.0',shell=['/','/jbku.webp','/manifest.webmanifest'];
self.addEventListener('install',event=>event.waitUntil(caches.open(version).then(c=>c.addAll(shell)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 for(const k of await caches.keys())if(k.startsWith('jbku-v5.')&&k!==version)await caches.delete(k);
 await self.clients.claim()
})()));
self.addEventListener('fetch',event=>{
 const r=event.request,u=new URL(r.url);
 if(r.method!=='GET'||u.origin!==location.origin||u.search||!shell.includes(u.pathname))return;
 event.respondWith((async()=>{
 try{const res=await fetch(r);if(res.ok||![402,403,404,410,423,429,500,502,503,504].includes(res.status))return res}catch{}
 return await caches.match(r,{cacheName:version})||Response.error()
 })())
})
