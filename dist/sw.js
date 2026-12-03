const cacheName='asteroid-patrol-app-163';
const home=new URL('./',self.registration.scope).href;
const assets=['app.webmanifest','icon-192.png','icon-512.png'].map(path=>new URL(path,home).href);
self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const cache=await caches.open(cacheName);
    await cache.addAll(assets);
    const response=await fetch(home,{cache:'reload',credentials:'same-origin'});
    if(response.ok&&!response.redirected)await cache.put(home,response);
    await self.skipWaiting();
  })());
});
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    for(const key of await caches.keys())if(key.startsWith('asteroid-patrol-app-')&&key!==cacheName)await caches.delete(key);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch',event=>{
  const request=event.request,url=new URL(request.url);
  if(request.method!=='GET'||url.origin!==self.location.origin)return;
  if(request.mode==='navigate'&&(url.href===home||url.pathname===new URL(home).pathname)){
    event.respondWith((async()=>{
      const cache=await caches.open(cacheName);
      try{
        const response=await fetch(request);
        if(response.ok&&!response.redirected)await cache.put(home,response.clone());
        return response;
      }catch(error){
        const offline=await cache.match(home);
        if(offline)return offline;
        throw error;
      }
    })());
  }else if(assets.includes(url.href)){
    event.respondWith((async()=>(await caches.match(request))||fetch(request))());
  }
});