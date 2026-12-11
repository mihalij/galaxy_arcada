const scope=new URL(self.registration.scope);
const home=new URL('./',scope).href;
const entry=new URL('index.html',home);
const cachePrefix='asteroid-patrol:'+scope.pathname+':';
const cacheName=cachePrefix+'246';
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
    for(const key of await caches.keys())if(key.startsWith(cachePrefix)&&key!==cacheName)await caches.delete(key);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch',event=>{
  const request=event.request,url=new URL(request.url);
  if(request.method!=='GET'||url.origin!==scope.origin)return;
  if(request.mode==='navigate'&&(url.pathname===scope.pathname||url.pathname===entry.pathname)){
    event.respondWith((async()=>{
      const cache=await caches.open(cacheName);
      let response;
      try{
        response=await fetch(request);
      }catch(error){
        const offline=await cache.match(home);
        if(offline)return offline;
        throw error;
      }
      if(response.ok&&!response.redirected){
        try{await cache.put(home,response.clone());}catch{}
      }
      return response;
    })());
  }else if(assets.includes(url.href)){
    event.respondWith((async()=>{
      const cache=await caches.open(cacheName);
      return (await cache.match(request))||fetch(request);
    })());
  }
});
