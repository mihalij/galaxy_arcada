const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { readFile, mkdtempDisposable } = require('node:fs/promises');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const prepareAndroidAssets = require('./prepare-android-assets.cjs');

async function eventually(check, description) {
  const end = Date.now() + 10000;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await delay(80);
  }
  throw Error('Timed out: ' + description);
}

function connect(url) {
  const socket = new WebSocket(url);
  const ready = once(socket, 'open');
  let id = 0;
  async function send(method, params = {}) {
    await ready;
    const request = ++id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.removeEventListener('message', receive);
        reject(Error('DevTools timeout: ' + method));
      }, 5000);
      function receive(event) {
        const response = JSON.parse(event.data);
        if (response.id !== request) return;
        clearTimeout(timer);
        socket.removeEventListener('message', receive);
        if (response.error) reject(Error(response.error.message));
        else resolve(response.result);
      }
      socket.addEventListener('message', receive);
      socket.send(JSON.stringify({ id: request, method, params }));
    });
  }
  async function evaluate(expression) {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  }
  return { send, evaluate, close: () => socket.close() };
}

async function checkOffline({send,evaluate},base){
  await eventually(()=>evaluate('Boolean(navigator.serviceWorker?.controller)'), 'offline cache installation');
  await send('Network.enable');
  await send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  try{
    await send('Page.navigate',{url:base+'index.html?offline-smoke'});
    await eventually(()=>evaluate("location.search==='?offline-smoke'&&typeof ui!=='undefined'"),
      'cached /index.html with the network disabled');
    await evaluate('ui.go.click()');
    await eventually(()=>evaluate("mode==='play'&&distance>0"),'offline flight start');
  }finally{
    await send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
  }
}
async function checkTouch({send,evaluate},base){
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:720,deviceScaleFactor:1,mobile:true});
  await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:3});
  await send('Page.navigate',{url:base+'?touch-smoke'});
  await eventually(()=>evaluate("location.search==='?touch-smoke'&&typeof ui!=='undefined'"),'mobile game initialization');
  assert(await evaluate("document.body.dataset.touch==='true'&&getComputedStyle(ui.touchSettings).display!=='none'"),
    'Mobile browser exposes the touch settings');
  assert(await evaluate(`(()=>{
    const readout=ui.threatReadout.getBoundingClientRect(),tile=ui.distance.closest('.range-tile').getBoundingClientRect();
    const previous=distance;
    try{
      distance=threatStepKm-1;hud();
      if(ui.threatRemaining.textContent!=='1 км'||ui.threatFill.style.width!=='99%')return false;
      distance=threatStepKm;hud();
      return ui.threatRemaining.textContent===numberFormat.format(threatStepKm)+' км'&&
        ui.threatFill.style.width==='0%'&&readout.width>0&&readout.right<=tile.right;
    }finally{distance=previous;hud();}
  })()`),'The mobile distance tile displays and resets the threat countdown at the milestone');
  await evaluate("ui.touchMode.value='auto';ui.touchMode.onchange();ui.go.click()");
  await eventually(()=>evaluate('shots.length>0'),'mobile autofire');
  assert(await evaluate("getComputedStyle(ui.touchFire).display==='none'"),'Autofire hides the fire button');
  await evaluate("ui.pause.click();ui.touchMode.value='drag';ui.touchMode.onchange();ui.go.click()");
  assert(await evaluate("getComputedStyle(ui.touchControls).display==='none'"),'Drag mode hides the joystick');
  await evaluate("ui.pause.click();ui.touchMode.value='dual';ui.touchMode.onchange();ui.go.click()");
  assert(await evaluate("getComputedStyle(ui.touchControls).display!=='none'&&getComputedStyle(ui.touchFire).display!=='none'"),
    'Dual mode displays the joystick and fire button');
}

async function checkAndroidLayout({send,evaluate},url){
  await send('Emulation.setDeviceMetricsOverride',{width:320,height:640,deviceScaleFactor:1,mobile:true});
  await send('Page.navigate',{url});
  await eventually(()=>evaluate("location.pathname==='/android/index.html'&&document.readyState==='complete'&&typeof androidEdition!=='undefined'&&androidEdition&&document.body.dataset.touch==='true'"),'Android asset initialization');
  for(const density of [100,65]){
    const layout=await evaluate(`(()=>{
      ui.hudDensity.value=${density};
      ui.hudDensity.oninput();
      const bounds=element=>element.getBoundingClientRect().toJSON();
      const hud=bounds(ui.flightHud),menu=bounds(ui.go),distance=bounds(ui.threatReadout);
      const tile=bounds(ui.distance.closest('.range-tile')),boss=bounds(ui.bossHud);
      return {hud,menu,distance,tile,boss,width:innerWidth};
    })()`);
    const {hud,menu,distance,tile,boss,width}=layout;
    assert(hud.left>=-1&&hud.right<=width+1&&menu.top>=hud.bottom-1&&
      distance.width>0&&distance.right<=tile.right+1&&boss.width>0&&boss.right<=hud.right+1,
      'Android HUD fits at density '+density+' '+JSON.stringify(layout));
  }
  await send('Page.bringToFront');
  await eventually(()=>evaluate("!document.hidden&&document.hasFocus()"),'Android page focus');
  assert(await evaluate(`(()=>{
    ui.shopOpen.click();ui.tabSkins.click();
    const card=ui.skins.firstElementChild,thumbnail=card.querySelector('.skin-thumbnail');
    const cardBounds=card.getBoundingClientRect(),image=thumbnail.getBoundingClientRect();
    const fits=image.width>0&&image.height>0&&image.left>=cardBounds.left&&image.right<=cardBounds.right;
    ui.shopClose.click();
    return fits;
  })()`),'Skin thumbnails fit the catalog on a 320px Android viewport');
  assert(await evaluate(`(()=>{
    ui.touchMode.value='auto';ui.touchMode.onchange();ui.go.click();
    update(1/60);
    return mode==='play'&&pilot.shots>0&&getComputedStyle(ui.touchFire).display==='none';
  })()`),'The Android centered stick fires during the first flight step');
}

async function main() {
  const browserPath = process.env.BROWSER_PATH || 'google-chrome';
  const assets = new Map([
    ['index.html', 'text/html; charset=utf-8'], ['sw.js', 'text/javascript'],
    ['app.webmanifest', 'application/manifest+json'], ['icon-192.png', 'image/png'], ['icon-512.png', 'image/png']
  ]);
  const dist = path.resolve(__dirname, '../dist');
  const files = new Map(await Promise.all([...assets.keys()].map(async name=>[name,await readFile(path.join(dist,name))])));
  using android = require('node:fs').mkdtempDisposableSync(path.join(tmpdir(), 'patrol-android-smoke-'));
  prepareAndroidAssets(android.path);
  const androidPage = await readFile(path.join(android.path, 'index.html'));
  const server = createServer((request, response) => {
    const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
    if(pathname==='/android/index.html'){
      response.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(androidPage);
      return;
    }
    const name = pathname === '/galaxy_arcada/' ? 'index.html' : pathname.replace(/^\/galaxy_arcada\//, '');
    if (!files.has(name)) { response.writeHead(404).end(); return; }
    response.writeHead(200, { 'Content-Type': assets.get(name) }).end(files.get(name));
  });
  const profile = await mkdtempDisposable(path.join(tmpdir(), 'asteroid-browser-'));
  let browser, devtools;
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port + '/galaxy_arcada/';
    let spawnError,stderr='';
    browser = spawn(browserPath, ['--headless=new','--remote-debugging-port=0','--no-first-run','--disable-gpu','--user-data-dir='+profile.path,base], { stdio:['ignore','ignore','pipe'], windowsHide:true });
    browser.on('error', error => { spawnError = error; });
    browser.stderr.on('data', chunk=>{stderr=(stderr+chunk).slice(-6000);});
    const port = await eventually(async()=>{
      if(spawnError)throw spawnError;
      if(browser.exitCode!==null||browser.signalCode!==null)throw Error('Browser exited during startup: '+stderr);
      try{return (await readFile(path.join(profile.path,'DevToolsActivePort'),'utf8')).split(/\s/)[0];}catch{return null;}
    },'browser startup ').catch(error=>{throw Error(error.message+'\n'+stderr);});
    const page = await eventually(async()=>{
      const response = await fetch('http://127.0.0.1:'+port+'/json/list');
      return (await response.json()).find(target=>target.url.startsWith(base));
    },'game tab');
    devtools = connect(page.webSocketDebuggerUrl);
    const { evaluate, send } = devtools;
    await eventually(()=>evaluate("typeof ui!=='undefined'&&Boolean(ui.go)"),'game initialization');
    assert(await evaluate(`(()=>{
      const previousMuted=muted,previousVolume=preferences.musicVolume;
      try{
        setMuted(true);ui.midiPreview.click();
        if(previewZone!==null||!muted||localStorage.getItem('asteroid-patrol-mute')!=='1'||
          !ui.midiMessage.textContent.includes('Включи звук'))return false;
        setMuted(false);preferences.musicVolume=0;ui.midiPreview.click();
        return previewZone===null&&ui.midiMessage.textContent.includes('громкость музыки');
      }finally{setMuted(previousMuted);preferences.musicVolume=previousVolume;}
    })()`),'Preview respects the saved mute and music volume settings');
    await evaluate("ui.go.click()");
    await eventually(()=>evaluate("mode==='play'&&distance>0"),'flight start');
    assert(await evaluate("lastOpening===zoneIndex()&&new Set(zoneOrder).size===zones.length"),
      'An ordinary launch records its starting location and visits each location once per cycle');
    await eventually(()=>evaluate("audio?.state==='running'&&Boolean(musicBus)"),'game audio startup');
    assert(await evaluate("(()=>{ui.effectsVolume.value=0;ui.effectsVolume.oninput();return effectsBus.gain.value===0&&musicBus.gain.value>0;})()"),
      'Disabling sound effects keeps music playing');
    assert(await evaluate("(()=>{ui.effectsVolume.value=35;ui.effectsVolume.oninput();return Math.abs(effectsBus.gain.value-.35)<.00001&&JSON.parse(localStorage.getItem('asteroid-patrol-custom-ui')).effectsVolume===35;})()"),
      'The effect volume updates and persists independently');
    await send('Input.dispatchKeyEvent',{type:'keyDown',key:' ',code:'Space',windowsVirtualKeyCode:32});
    await eventually(()=>evaluate('shots.length>0'),'player fire');
    await send('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32});
    await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    assert(await evaluate("mode==='paused'&&keys.size===0"),'Escape pauses and clears input');
    assert(await evaluate(`(()=>{
      ui.go.click();
      keys.add('Space');aim={x:20,y:20,id:45};
      touch.move=46;touch.fire=47;setTouchVector(.5,.4);
      ui.touchFire.dataset.held='true';
      dispatchEvent(new Event('blur'));
      dispatchEvent(new Event('focus'));
      return mode==='paused'&&keys.size===0&&aim===null&&touch.move===null&&touch.fire===null&&
        touch.x===0&&touch.y===0&&ui.touchFire.dataset.held==='false';
    })()`),'Losing focus pauses flight and clears keyboard and touch input until explicit resume');
    assert(await evaluate(`(()=>{
      const previousSkin=wallet.skin,previousWeapon=wallet.weapon,balance=wallet.crystals;
      ui.shopOpen.click();ui.tabSkins.click();
      const available=skins.findIndex((_,index)=>index!==previousSkin);
      previewShip(previousWeapon,available);
      if(ui.previewCompare.hidden||!ui.previewCompareLegend.hidden)return false;
      ui.previewCompare.click();
      const stage=ui.shipPreview.getContext('2d');
      const hasShip=x=>stage.getImageData(x,30,125,155).data.some((value,index)=>index%4===3&&value>180);
      if(ui.previewCompareLegend.hidden||ui.previewCompare.getAttribute('aria-pressed')!=='true'||
        !hasShip(14)||!hasShip(181)||wallet.skin!==previousSkin||wallet.crystals!==balance)return false;
      ui.previewEquipped.click();
      const reset=ui.previewCompare.hidden&&ui.previewCompareLegend.hidden;
      ui.shopClose.click();
      return reset;
    })()`),'Hangar comparison renders both ships and leaves the equipped skin and balance intact');
    assert(await evaluate(`(()=>{
      const index=skins.findIndex(skin=>skin.name==='Гранатовый скат');
      if(index<0||skins.length!==skinStyles.length||skins.length!==skinHulls.length)return false;
      ui.shopOpen.click();ui.tabSkins.click();
      const card=ui.skins.children[index];
      const preview=card.querySelector('button'),thumbnail=card.querySelector('.skin-thumbnail');
      if(!card.textContent.includes('золотые решётки')||!preview||!thumbnail)return false;
      const thumbnailPixels=thumbnail.getContext('2d').getImageData(0,0,thumbnail.width,thumbnail.height).data;
      if(!thumbnailPixels.some((value,offset)=>offset%4===3&&value>200))return false;
      if(ui.skins.querySelectorAll('.skin-thumbnail').length!==skins.length)return false;
      previewShip(wallet.weapon,index);
      const canvas=ui.shipPreview;
      const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
      let gold=0,red=0;
      for(let offset=0;offset<pixels.length;offset+=4){
        if(pixels[offset+3]<120)continue;
        if(pixels[offset]>210&&pixels[offset+1]>175&&pixels[offset+2]<175)gold++;
        if(pixels[offset]>210&&pixels[offset+1]<165)red++;
      }
      const result=ui.previewName.textContent.includes('Гранатовый скат')&&
        skinHulls[index].hull.some(([x,y])=>x===43&&y===-24)&&gold>40&&red>40;
      ui.shopClose.click();
      return result;
    })()`),'The Garnet Ray has its own hangar card, swept hull, and two-tone paint');
    assert(await evaluate(`(()=>{
      const previousShots=shots.length,previousBalance=wallet.coins;
      const weapon=weapons.findIndex(gun=>gun.fan);
      ui.shopOpen.click();ui.tabArsenal.click();previewShip(weapon,wallet.skin);
      if(ui.previewFire.hidden)return false;
      ui.previewFire.click();
      const stage=ui.shipPreview.getContext('2d');
      const pixels=stage.getImageData(130,100,60,30).data;
      const ok=hangarSalvo?.weapon===weapon&&weaponLanes(weapons[weapon]).length===5&&
        pixels.some((value,offset)=>offset%4===3&&value>180)&&shots.length===previousShots&&wallet.coins===previousBalance;
      ui.shopClose.click();
      return ok&&hangarSalvo===null;
    })()`),'The hangar test fires the preview weapon without changing flight shots or spending currency');
    assert(await evaluate(`(()=>{
      ui.shopOpen.click();ui.tabSkins.click();
      const shown=()=>[...ui.skins.children].filter(card=>!card.hidden);
      ui.skinAvailability.value='owned';ui.skinAvailability.onchange();
      if(ui.skinAvailabilityFilter.hidden||shown().length!==wallet.owned.length)return false;
      ui.skinAvailability.value='prestige';ui.skinAvailability.onchange();
      if(shown().length!==skins.filter(skin=>skin.resets).length)return false;
      ui.hangarSearch.value='Астральный';ui.hangarSearch.oninput();
      if(shown().length!==1||!shown()[0].textContent.includes('Астральный кузнец'))return false;
      ui.tabArsenal.click();
      const hidden=ui.skinAvailabilityFilter.hidden;
      ui.shopClose.click();
      return hidden;
    })()`),'Skin availability combines with search and stays scoped to the skin catalog');
    assert(await evaluate(`(async()=>{
      ui.shopOpen.click();ui.tabSkins.click();
      const skin=skins.findIndex((_,index)=>index!==wallet.skin);
      previewShip(wallet.weapon,skin);ui.previewCompare.click();ui.previewZoom.click();
      if(!ui.hangarZoom.open||ui.hangarZoomLegend.hidden||
        !ui.hangarZoomTitle.textContent.includes(skins[skin].name))return false;
      const canvas=ui.hangarZoomCanvas,stage=canvas.getContext('2d');
      const hasShip=x=>stage.getImageData(x,30,250,300).data.some((value,offset)=>offset%4===3&&value>150);
      if(!hasShip(25)||!hasShip(365))return false;
      const closed=new Promise(resolve=>ui.hangarZoom.addEventListener('close',resolve,{once:true}));
      ui.hangarZoom.querySelector('button').click();await closed;
      const focus=document.activeElement===ui.previewZoom;
      ui.shopClose.click();
      return focus;
    })()`),'The large hangar view preserves side-by-side comparison and restores keyboard focus');
    await evaluate('ui.shopOpen.click();ui.tabUpgrades.click();ui.shopClose.focus()');
    await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9,modifiers:8});
    assert(await evaluate("document.activeElement===ui.hangarSearch"),'Shift+Tab wraps to the last visible hangar control');
    await send('Input.insertText',{text:'МОЩНОСТЬ'});
    assert(await evaluate("[...ui.upgrades.children].some(card=>!card.hidden&&card.textContent.includes('Мощность'))&&[...ui.upgrades.children].some(card=>card.hidden)"),'Search filters visible upgrade cards without case sensitivity');
    await send('Input.insertText',{text:'000-no-match'});
    assert(await evaluate("!ui.hangarSearchEmpty.hidden"),'Search shows an empty state');
    await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    assert(await evaluate('ui.shop.hidden&&document.activeElement===ui.shopOpen'),'Escape closes the hangar and restores focus');
    assert(await evaluate(`(()=>{
      const sample=document.createElement('canvas'),original=ctx;
      sample.width=sample.height=40;ctx=sample.getContext('2d');
      try{
        const masks=new Set();
        for(const effect of ['poison','fire','electric']){
          ctx.clearRect(0,0,40,40);
          drawElementalBolt({effect,color:'#eeeeee',x:20,y:20,vx:0,vy:1,r:8});
          const pixels=ctx.getImageData(0,0,40,40).data;
          const alpha=Array.from({length:1600},(_,i)=>Number(pixels[i*4+3]>128));
          if(!alpha.includes(1))return false;
          masks.add(alpha.join(''));
        }
        return masks.size===3;
      }finally{ctx=original;}
    })()`),'Elemental projectiles have distinct silhouettes in the same color');
    assert(await evaluate(`(()=>{
      const previous={hp:player.hp,poisonLoss:player.poisonLoss,effects:player.effects,rewards,rings};
      try{
        player.hp=player.maxHp-1;player.poisonLoss=1;player.effects={poison:2.5};rewards=[];rings=[];
        updateEffectHud();
        if(ui.effectStatus.hidden||!effectChips.poison.textContent.includes('−1 щ.')||
          effectChips.poison.style.getPropertyValue('--effect-left')!=='50%')return false;
        tickPlayerEffects(2.5);updateEffectHud();
        return ui.effectStatus.hidden&&player.hp===player.maxHp&&rewards[0]?.text==='+1 щ.';
      }finally{
        Object.assign(player,{hp:previous.hp,poisonLoss:previous.poisonLoss,effects:previous.effects});
        ({rewards,rings}=previous);
        updateEffectHud();
      }
    })()`),'Elemental timer shows shield loss, time remaining and recovery');
    assert(await evaluate(`(()=>{
      updateBossHud();
      if(!ui.bossAttack.hidden)return false;
      const timeBeforeWarning=zoneTime,playSound=sound,previousMode=mode;
      const cues=[];
      try{
        mode='play';sound=type=>cues.push(type);
        zoneTime=bossArrival-5.01;updateBossHud();
        if(ui.bossHud.dataset.phase!=='approach'||cues.length)return false;
        zoneTime=bossArrival-5;updateBossHud();updateBossHud();
        if(cues.join()!=='bossWarning'||ui.bossLabel.textContent!=='Босс близко')return false;
      }finally{
        zoneTime=timeBeforeWarning;sound=playSound;mode=previousMode;updateBossHud();
      }
      spawnBoss();updateBossHud();
      if(ui.bossAttack.hidden||!ui.bossAttack.textContent.includes(bossWeapons[boss.weapon].name))return false;
      fireBossWeapon();boss.y=85;boss.fire=.4;updateBossHud();
      if(ui.bossAttack.dataset.ready!=='true'||!ui.bossAttack.textContent.includes(bossCounterattacks[boss.weapon].name))return false;
      fireBossWeapon();boss.fire=.7;updateBossHud();
      const changed=ui.bossAttack.dataset.ready==='false'&&ui.bossAttack.textContent.includes(bossCounterattacks[boss.weapon].name);
      boss=null;updateBossHud();
      return changed&&ui.bossAttack.hidden;
    })()`),'The HUD shows alternating attacks during combat and hides the label outside combat');
    assert(await evaluate(`(()=>{
      const previous={caches,medkitTimer,zoneTime,hp:player.hp,poisonLoss:player.poisonLoss,effects:player.effects};
      try{
        caches=[];zoneTime=20;medkitTimer=1;
        tickMedkit(.5);
        if(caches.length)return false;
        tickMedkit(.5);
        if(caches.length!==1||!caches[0].medkit||medkitTimer<45||medkitTimer>76)return false;
        medkitTimer=0;tickMedkit(1);
        if(caches.length!==1)return false;
        Object.assign(caches[0],{x:player.x,y:player.y});
        player.poisonLoss=0;player.hp=player.maxHp;
        updateCaches(0);
        if(caches.length!==1)return false;
        player.hp--;
        updateCaches(0);
        if(caches.length||player.hp!==player.maxHp||!rewards.some(reward=>reward.text==='+1 щит'))return false;
        medkitTimer=0;tickMedkit(1);
        const medkit=caches[0],y=Math.min(h-21,hudFloor()+24);
        Object.assign(medkit,{x:player.x,y});
        player.poisonLoss=1;player.hp=player.maxHp-2;player.effects={poison:4};
        const before=rewards.filter(reward=>reward.text==='Аптечка').length;
        updateCaches(0);updateCaches(0);
        if(!medkit.signaled||rewards.filter(reward=>reward.text==='Аптечка').length!==before+1)return false;
        Object.assign(medkit,{x:player.x,y:player.y});
        updateCaches(0);
        return caches.length===0&&player.hp===player.maxHp&&player.poisonLoss===0&&!player.effects.poison&&
          rewards.some(reward=>reward.text==='Яд снят · +2 щ.');
      }finally{
        ({caches,medkitTimer,zoneTime}=previous);
        player.hp=previous.hp;player.poisonLoss=previous.poisonLoss;player.effects=previous.effects;
      }
    })()`),'Rare medkits restore shields, clear poison and do not duplicate or overfill');
    assert(await evaluate(`(()=>{
      const previousDistance=distance,previousTraining=trainingBoss;
      const previousCoins=wallet.coins;
      const record=bestDistance;
      try{
        distance=record+123.5;wallet.coins+=7;
        const copy=parseBackup(JSON.stringify(createBackup()));
        if(copy.bestDistance!==record+123||copy.wallet.coins!==previousCoins+7||
          copy.history.length!==flightHistory.length||!ui.backupUpload.disabled||ui.backupPausedHint.hidden)return false;
        trainingBoss=0;
        return createBackup().bestDistance===record&&bestDistance===record;
      }finally{distance=previousDistance;trainingBoss=previousTraining;wallet.coins=previousCoins;}
    })()`),'A paused flight exports its latest distance and loot without recording practice as a flight');
    assert(await evaluate(`(()=>{
      const previous={objects,rewards,sparks,rings,flashes,points,flightTotals,wallet,random:Math.random,saveWallet};
      try{
        objects=[{type:'rock',hp:0,x:100,y:100,r:18}];
        rewards=[];sparks=[];rings=[];flashes=[];
        flightTotals={...flightTotals};wallet={...wallet};saveWallet=()=>{};
        Math.random=()=>.25;rewardEnemies();
        if(wallet.coins!==previous.wallet.coins||rewards.length)return false;
        Math.random=()=>.24;rewardEnemies();
        return wallet.coins===previous.wallet.coins+1&&flightTotals.coins===previous.flightTotals.coins+1&&
          rewards.length===1&&rewards[0].rockCoin&&rings.some(ring=>ring.color==='#ffcc6a');
      }finally{
        ({objects,rewards,sparks,rings,flashes,points,flightTotals,wallet,saveWallet}=previous);
        Math.random=previous.random;
      }
    })()`),'Rock coin rewards retain the 25 percent threshold and spawn a gold indicator');
    assert(await evaluate(`(()=>{
      const previousCtx=ctx,previousHazards=bossHazards;
      const labels=[];
      ctx=document.createElement('canvas').getContext('2d');
      ctx.fillText=(text,x,y)=>labels.push({text,x,y,color:ctx.fillStyle});
      try{
        const base={x:14,y:180,r:30,color:'#73d5ff',angle:1.5,initial:1};
        bossHazards=[
          {...base,type:'mine',wait:.42}, {...base,type:'beam',wait:.26},
          {...base,type:'battery',wait:.7}, {...base,type:'strike',wait:0}
        ];
        drawBossThreats();
        return labels.length===2&&labels[0].text==='0,5 с'&&labels[1].text==='0,3 с'&&
          labels[1].color==='#ffd185'&&labels.every(label=>label.x>=22&&label.y<=h-13);
      }finally{ctx=previousCtx;bossHazards=previousHazards;}
    })()`),'Boss warnings show rounded telegraph times and omit labels on live or grouped battery zones');
    assert(await evaluate(`(()=>{
      const previousCtx=ctx,canvas=document.createElement('canvas');
      canvas.width=canvas.height=96;ctx=canvas.getContext('2d');
      try{
        const shot={x:48,y:48,vx:0,speed:500,color:'#39baff',radius:0,blast:0};
        const mask=(sample,trail)=>{
          ctx.clearRect(0,0,96,96);drawPlayerShot(sample,trail);
          return ctx.getImageData(0,0,96,96).data;
        };
        const straight=mask(shot,false),diagonal=mask({...shot,vx:500},false),trail=mask(shot,true);
        const orb=mask({...shot,blast:30},false),wave=mask({...shot,radius:20},false);
        const alpha=(data,x,y)=>data[(y*96+x)*4+3];
        return alpha(straight,48,39)>200&&alpha(diagonal,54,42)>200&&alpha(diagonal,48,39)===0&&
          alpha(trail,48,63)>0&&alpha(straight,48,63)===0&&alpha(orb,52,48)>200&&alpha(wave,28,47)>0;
      }finally{ctx=previousCtx;}
    })()`),'Player shots follow their direction and have distinct projectile silhouettes');
    assert(await evaluate(`(()=>{
      const previousCtx=ctx,canvas=document.createElement('canvas');
      canvas.width=canvas.height=96;ctx=canvas.getContext('2d');
      try{
        const model={x:48,y:48,a:0,r:36,edge:Array(8).fill(.93),palette:rockTypes[0],maxHp:10};
        const render=hp=>{
          ctx.clearRect(0,0,96,96);drawRock({...model,hp});
          return ctx.getImageData(0,0,96,96).data;
        };
        const intact=render(10),light=render(8),critical=render(2);
        const changedPixels=image=>{
          let count=0;
          for(let offset=0;offset<image.length;offset+=4){
            if(Math.abs(image[offset]-intact[offset])>30)count++;
          }
          return count;
        };
        return changedPixels(light)>25&&changedPixels(critical)>changedPixels(light)*1.5&&
          ctx.globalAlpha===1&&ctx.getTransform().isIdentity;
      }finally{ctx=previousCtx;}
    })()`),'Asteroid fractures branch as durability drops without changing the canvas state');
    assert(await evaluate(`(()=>{
      const previousCtx=ctx,previousSparks=sparks;
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=64;ctx=canvas.getContext('2d');
      try{
        const model={x:32,y:32,a:.4,r:38,palette:rockTypes[0]};
        sparks=Array(189).fill({});
        scatterRockFragments(model);
        const fragment=sparks.at(-1);
        if(sparks.length!==190||fragment.facet!==model.palette.light)return false;
        drawRockFragment(fragment);
        const pixels=ctx.getImageData(0,0,64,64).data;
        const shades=new Set();
        for(let i=0;i<pixels.length;i+=4)if(pixels[i+3]===255)shades.add(pixels[i]);
        return shades.size>=2&&ctx.getTransform().isIdentity;
      }finally{ctx=previousCtx;sparks=previousSparks;}
    })()`),'Rock fragments use the parent asteroid palette and keep a bounded effects count');
    assert(await evaluate(`(()=>{
      const previousCtx=ctx,previousTrail=engineTrail,previousTimer=exhaustTimer,previousBank=bank;
      const previousX=player.x,previousY=player.y;
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=120;ctx=canvas.getContext('2d');
      try{
        engineTrail=[];exhaustTimer=0;bank=0;player.x=25;player.y=35;
        updateEngineTrail(.04);
        player.x=55;updateEngineTrail(.04);
        player.x=80;updateEngineTrail(.04);
        drawEngineTrail();
        const alpha=ctx.getImageData(40,61,1,1).data[3];
        for(let i=0;i<75;i++)updateEngineTrail(.016);
        return alpha>0&&engineTrail.length<=9&&ctx.globalAlpha===1;
      }finally{
        ctx=previousCtx;engineTrail=previousTrail;exhaustTimer=previousTimer;bank=previousBank;
        player.x=previousX;player.y=previousY;
      }
    })()`),'The engine trail follows previous ship positions and fades within a bounded history');
    assert(await evaluate(`(()=>{
      const previousCtx=ctx,previous={...player};
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=96;ctx=canvas.getContext('2d');
      try{
        player.x=48;player.y=48;player.shieldImpact={angle:0,color:'#80ee68',life:.36};
        drawShieldImpact();
        const alpha=(x,y)=>ctx.getImageData(x,y,1,1).data[3];
        return alpha(77,48)>200&&alpha(19,48)===0&&ctx.globalAlpha===1;
      }finally{ctx=previousCtx;Object.assign(player,previous);delete player.shieldImpact;}
    })()`),'Shield impact lights the side facing the attack without affecting other canvas layers');
    assert(await evaluate(`(()=>{
      const previousCtx=ctx,previousWidth=w,previousHeight=h;
      const canvas=document.createElement('canvas');
      canvas.width=240;canvas.height=160;ctx=canvas.getContext('2d');w=240;h=160;
      try{
        const count=progress=>{
          ctx.clearRect(0,0,w,h);drawJumpStreaks(progress,'#ff5533','#2288ff');
          const data=ctx.getImageData(0,0,w,h).data;
          let warm=0,cold=0;
          for(let offset=0;offset<data.length;offset+=4){
            if(data[offset+3]<25)continue;
            if(data[offset]>data[offset+2])warm++;else cold++;
          }
          return {warm,cold};
        };
        const before=count(0),during=count(.5),after=count(1);
        return before.warm+before.cold+after.warm+after.cold===0&&
          during.warm>80&&during.cold>80&&ctx.globalAlpha===1;
      }finally{ctx=previousCtx;w=previousWidth;h=previousHeight;}
    })()`),'Sector jumps combine departure and arrival colors and disappear at both endpoints');
    assert(await evaluate(`(()=>{
      const previousCtx=ctx,canvas=document.createElement('canvas'),floor=hudFloor();
      canvas.width=180;canvas.height=Math.ceil(floor)+60;ctx=canvas.getContext('2d');
      try{
        const model={x:90,y:-85,r:42,color:'#ff8866'};
        drawBossArrival(model);
        const box=()=>ctx.getImageData(35,Math.ceil(floor)+4,110,24).data;
        const visible=box().some((value,index)=>index%4===3&&value>50);
        ctx.clearRect(0,0,canvas.width,canvas.height);
        drawBossArrival({...model,y:floor+35});
        return visible&&!box().some(value=>value!==0)&&ctx.getTransform().isIdentity;
      }finally{ctx=previousCtx;}
    })()`),'The boss arrival marker is visible below the HUD and vanishes after entry');
    assert(await evaluate(`(()=>{
      const previousCtx=ctx,previousBoss=boss,previousTime=time;
      const canvas=document.createElement('canvas');
      canvas.width=160;canvas.height=120;ctx=canvas.getContext('2d');
      try{
        boss={x:80,y:55,r:42,weapon:0,color:'#65baff',hp:100,maxHp:100};
        const renderBoss=()=>{
          ctx.clearRect(0,0,160,120);drawBoss();
          return ctx.getImageData(0,0,160,120).data;
        };
        const before=renderBoss();
        const dealtAt=time;dealDamage(boss,2);
        if(boss.armorHitAt!==dealtAt||boss.hp>=100)return false;
        const hit=renderBoss();
        time+=.2;
        const after=renderBoss();
        boss.hp=25;
        const critical=renderBoss();
        const differences=(a,b)=>a.reduce((count,value,index)=>count+Number(Math.abs(value-b[index])>20),0);
        return differences(hit,before)>100&&differences(after,before)===0&&
          differences(critical,after)>10&&ctx.globalAlpha===1;
      }finally{ctx=previousCtx;boss=previousBoss;time=previousTime;}
    })()`),'Boss armor flashes on damage and displays warning lights at critical health');
    assert(await evaluate(`(()=>{
      const previousCtx=ctx,canvas=document.createElement('canvas');
      canvas.width=180;canvas.height=170;ctx=canvas.getContext('2d');
      try{
        const model={x:90,y:70,r:44,weapon:0,color:'#65baff'};
        const sample=age=>{
          ctx.clearRect(0,0,180,170);drawBossWreck({model,age});
          return ctx.getImageData(0,0,180,170).data;
        };
        const early=sample(.08),late=sample(.55),ended=sample(.91);
        const sum=image=>image.reduce((total,value,index)=>total+(index%4===3?value:0),0);
        return sum(early)>sum(late)&&sum(late)>0&&sum(ended)===0&&ctx.globalAlpha===1;
      }finally{ctx=previousCtx;}
    })()`),'The defeated boss breaks up in stages and fades out');
    assert(await evaluate(`(()=>{
      const previousCtx=ctx,previousRecharge=player.shieldRecharge;
      const canvas=document.createElement('canvas'),segments=[];
      ctx=canvas.getContext('2d');ctx.arc=(...args)=>segments.push(args);
      try{
        startShieldRecharge('#7bfff0');
        player.shieldRecharge.life=shieldRechargeDuration*.9;
        drawShieldRecharge();
        const early=segments.length;segments.length=0;
        player.shieldRecharge.life=shieldRechargeDuration*.4;
        drawShieldRecharge();
        return early>0&&early<8&&segments.length===8&&ctx.globalAlpha===1;
      }finally{ctx=previousCtx;player.shieldRecharge=previousRecharge;}
    })()`),'Shield recovery fills a segmented ring and restores canvas state');
    assert(await evaluate(`(()=>{
      const previousCtx=ctx,previous={x:player.x,y:player.y,effects:player.effects};
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=96;ctx=canvas.getContext('2d');
      try{
        player.x=48;player.y=48;
        const colored=effects=>{
          player.effects=effects;
          ctx.clearRect(0,0,96,96);drawPlayerEffects();
          const pixels=ctx.getImageData(0,0,96,96).data;
          const colors=[0,0,0];
          for(let offset=0;offset<pixels.length;offset+=4){
            if(pixels[offset+3]<45)continue;
            const [r,g,b]=pixels.subarray(offset,offset+3);
            if(g>r+40&&g>b+40)colors[0]++;
            if(r>g+40&&r>b+40)colors[1]++;
            if(b>r+60&&g>r+60)colors[2]++;
          }
          return colors;
        };
        const empty=colored({}),all=colored({poison:1,fire:1,electric:1});
        return empty.every(value=>value===0)&&all.every(value=>value>12)&&ctx.getTransform().isIdentity;
      }finally{ctx=previousCtx;Object.assign(player,previous);}
    })()`),'The ship renders distinct poison, burn, and electric effects only while active');
    assert(await evaluate(`(()=>{
      const previousCtx=ctx,canvas=document.createElement('canvas');
      canvas.width=180;canvas.height=120;ctx=canvas.getContext('2d');
      try{
        const enemy={x:35,y:55,aimX:60,aimY:55,meleePhase:'warn',meleeTimer:.15,
          kind:{melee:'armored',charge:180,range:15,windup:.65,color:'#49b8ff'}};
        const alpha=(x,y)=>ctx.getImageData(x,y,1,1).data[3];
        drawMeleeWarning(enemy);
        if(alpha(110,61)===0||alpha(110,75)!==0||ctx.getLineDash().length)return false;
        ctx.clearRect(0,0,180,120);
        drawMeleeWarning({...enemy,kind:{...enemy.kind,melee:'pulse',range:28}});
        return alpha(35,55)>0&&alpha(70,55)===0&&ctx.getTransform().isIdentity;
      }finally{ctx=previousCtx;}
    })()`),'Melee warnings distinguish a full charge corridor from a circular pulse');
    assert(await evaluate(`(()=>{
      const previousCtx=ctx,canvas=document.createElement('canvas');
      canvas.width=canvas.height=64;ctx=canvas.getContext('2d');
      try{
        const bolt={x:32,y:32,vx:170,vy:0,r:8,color:'#ff5566'};
        const alpha=(x,y)=>ctx.getImageData(x,y,1,1).data[3];
        ctx.fillStyle='#efecdf';ctx.fillRect(0,0,64,64);
        drawEnemyBolt(bolt,false);
        const edge=ctx.getImageData(23,32,1,1).data,core=ctx.getImageData(34,32,1,1).data;
        if(edge[0]>100||core[0]<230||core[1]<180||ctx.globalAlpha!==1)return false;
        ctx.clearRect(0,0,64,64);
        drawEnemyBolt(bolt,false);
        if(alpha(43,32)!==0||alpha(32,38)===0)return false;
        ctx.clearRect(0,0,64,64);drawEnemyBolt({...bolt,tracking:1},false);
        if(alpha(43,32)===0||alpha(23,26)===0)return false;
        ctx.clearRect(0,0,64,64);drawEnemyBolt({...bolt,fragment:.8},false);
        return alpha(40,32)>0&&alpha(36,38)===0&&ctx.getTransform().isIdentity;
      }finally{ctx=previousCtx;}
    })()`),'Missiles and splitting rounds retain distinct silhouettes without trails');
    assert(await evaluate(`(()=>{
      const previousCtx=ctx,previousBonus=activeBonus,previousX=player.x,previousY=player.y;
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=96;ctx=canvas.getContext('2d');
      try{
        player.x=player.y=48;
        const alpha=(x,y)=>ctx.getImageData(x,y,1,1).data[3];
        activeBonus=pilotBonuses.find(bonus=>bonus.id==='power');drawPlayerBoost();
        if(alpha(48,19)===0||alpha(48,48)>0)return false;
        ctx.clearRect(0,0,96,96);
        activeBonus=pilotBonuses.find(bonus=>bonus.id==='guard');drawPlayerBoost();
        if(alpha(48,48)===0||alpha(48,16)===0)return false;
        ctx.clearRect(0,0,96,96);
        activeBonus=pilotBonuses.find(bonus=>bonus.id==='rapid');drawPlayerBoost();
        return alpha(72,50)>0&&alpha(48,48)===0&&ctx.globalAlpha===1;
      }finally{ctx=previousCtx;activeBonus=previousBonus;player.x=previousX;player.y=previousY;}
    })()`),'Each temporary boost has a distinct on-ship visual');
    assert(await evaluate(`(()=>{
      const previousCtx=ctx,previousWidth=w,previousHeight=h;
      const canvas=document.createElement('canvas');
      canvas.width=300;canvas.height=200;ctx=canvas.getContext('2d');w=300;h=200;
      try{
        const bounds=(time,economy)=>{
          ctx.clearRect(0,0,w,h);drawDistantComet(time,0,economy);
          const pixels=ctx.getImageData(0,0,w,h).data;
          let count=0,left=w;
          for(let offset=3;offset<pixels.length;offset+=4){
            if(pixels[offset]<10)continue;
            count++;left=Math.min(left,((offset-3)/4)%w);
          }
          return {count,left};
        };
        const empty=bounds(4,false),first=bounds(17.2,false),second=bounds(18.5,false);
        const compact=bounds(18.5,true);
        return empty.count===0&&first.count>20&&second.left<first.left&&
          compact.count>0&&compact.count<second.count&&ctx.globalAlpha===1;
      }finally{ctx=previousCtx;w=previousWidth;h=previousHeight;}
    })()`),'Distant comets move across the background with a lighter Android rendering path');
    assert(await evaluate(`(()=>{
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=120;
      const layer=canvas.getContext('2d'),world={x:.5,y:.5,r:.34,tint:'#96a9dc'};
      const sample=light=>{
        layer.clearRect(0,0,120,120);paintWorld(layer,120,120,world,1691,light);
        return [layer.getImageData(32,60,1,1).data[2],layer.getImageData(88,60,1,1).data[2]];
      };
      const left=sample({x:-.84,y:0,z:.54}),right=sample({x:.84,y:0,z:.54});
      return left[0]>left[1]+35&&right[1]>right[0]+35&&planetLight(0).x<0&&planetLight(1).x>0;
    })()`),'The lit side of a planet follows the sector light direction');
    assert(await evaluate(`(()=>{
      const previousCtx=ctx,canvas=document.createElement('canvas');
      canvas.width=canvas.height=120;ctx=canvas.getContext('2d');
      try{
        ctx.translate(60,60);ctx.lineWidth=4;
        drawRingBand(35,.5,0,Math.PI,Math.PI/2,.27,[200,220,255],.8);
        const middle=ctx.getImageData(60,77,1,1).data[3],rim=ctx.getImageData(92,67,1,1).data[3];
        return middle>0&&rim>middle*2;
      }finally{ctx=previousCtx;}
    })()`),'The night-side shadow dims the affected ring arc');
    assert(await evaluate(`(()=>{
      const previousCtx=ctx,canvas=document.createElement('canvas');
      canvas.width=240;canvas.height=120;ctx=canvas.getContext('2d');
      try{
        const world={ring:1,tint:'#b8d5ff'},light={x:-.84,y:0,z:.54};
        drawPlanetMoon(120,60,30,world,0,light);
        drawPlanetMoon(120,60,30,world,Math.PI,light);
        const shade=ctx.getImageData(186,60,1,1).data[3],day=ctx.getImageData(54,60,1,1).data[3];
        return shade>0&&day>shade*2&&ctx.globalAlpha===1;
      }finally{ctx=previousCtx;}
    })()`),'A moon dims behind the planet and stays lit on the star-facing side');
    assert(await evaluate(`(()=>{
      const previousCtx=ctx,canvas=document.createElement('canvas');
      canvas.width=canvas.height=100;ctx=canvas.getContext('2d');
      try{
        const star={x:.4,y:.5,phase:Math.PI/2,color:'#d0e0ff'};
        drawStarGlints(0,[star],10,5,80,80);
        const centered=ctx.getImageData(42,45,1,1).data[3];
        ctx.clearRect(0,0,100,100);
        drawStarGlints(Math.PI/.72,[star],10,5,80,80);
        return centered>30&&ctx.getImageData(42,45,1,1).data[3]===0&&ctx.globalAlpha===1;
      }finally{ctx=previousCtx;}
    })()`),'Bright star glints stay aligned with the distant layer and fade out between peaks');
    assert(await evaluate(`(()=>{
      const previousCtx=ctx,previousWidth=w,previousHeight=h;
      const canvas=document.createElement('canvas');
      canvas.width=320;canvas.height=240;ctx=canvas.getContext('2d');w=320;h=240;
      try{
        const sample=time=>{
          ctx.clearRect(0,0,w,h);drawDerelictDock(time,false);
          return ctx.getImageData(0,0,w,h).data;
        };
        const before=sample(0),after=sample(4);
        let hull=0,lights=0,different=0;
        for(let i=0;i<before.length;i+=4){
          if(before[i+3]>100)hull++;
          if(before[i+3]>60&&before[i]>130&&before[i]>before[i+2]+35)lights++;
          if(Math.abs(before[i+3]-after[i+3])>30)different++;
        }
        return spaceScenes.findIndex(scene=>scene.derelictDock)===zones.findIndex(zone=>zone.name==='Верфи потерянного флота')&&
          hull>200&&lights>0&&different>25&&ctx.getTransform().isIdentity;
      }finally{ctx=previousCtx;w=previousWidth;h=previousHeight;}
    })()`),'The derelict dock is painted only for the shipyards and has moving beacon highlights');
    assert(await evaluate(`(()=>{
      const previousCtx=ctx,canvas=document.createElement('canvas');
      canvas.width=100;canvas.height=100;ctx=canvas.getContext('2d');
      try{
        const model={x:50,y:55,r:20,maxHp:12};
        const pixel=(x,y)=>ctx.getImageData(x,y,1,1).data;
        drawRockIntegrity({...model,hp:12});
        if(pixel(39,29)[3])return false;
        drawRockIntegrity({...model,hp:4});
        const fill=pixel(39,29),empty=pixel(55,29),border=pixel(55,27);
        return fill[0]>230&&fill[1]>160&&fill[2]<160&&empty[2]<155&&
          border[0]<25&&ctx.globalAlpha===1;
      }finally{ctx=previousCtx;}
    })()`),'Damaged asteroids have a dark-backed integrity meter with an amber critical fill');
    assert(await evaluate(`(()=>{
      const previousCtx=ctx,previousWidth=w,previousHeight=h;
      const canvas=document.createElement('canvas');
      canvas.width=320;canvas.height=240;ctx=canvas.getContext('2d');w=320;h=240;
      try{
        drawOrbitalFort(0,false);
        const pixels=ctx.getImageData(0,0,w,h).data;
        const center=ctx.getImageData(243,74,1,1).data[3];
        let hull=0,bevels=0;
        for(let i=0;i<pixels.length;i+=4){
          if(pixels[i+3]>100)hull++;
          if(pixels[i+3]>100&&pixels[i]>63&&pixels[i+1]>90)bevels++;
        }
        return spaceScenes.findIndex(scene=>scene.orbitalFort)===zones.findIndex(zone=>zone.name==='Звёздные врата')&&
          center===0&&hull>600&&bevels>65&&ctx.getTransform().isIdentity;
      }finally{ctx=previousCtx;w=previousWidth;h=previousHeight;}
    })()`),'The Star Gates fort has a clear opening and distinct armored facets');
    assert(await evaluate(`(()=>{
      const previousCtx=ctx,previousWidth=w,previousHeight=h;
      const canvas=document.createElement('canvas');
      canvas.width=320;canvas.height=240;ctx=canvas.getContext('2d');w=320;h=240;
      try{
        const sample=light=>{
          ctx.clearRect(0,0,w,h);drawOrbitalFort(0,false,light);
          return ctx.getImageData(0,0,w,h).data;
        };
        const left=sample({x:-.84,y:-.1}),right=sample({x:.84,y:.1});
        let changes=0,minX=w,minY=h,maxX=0,maxY=0;
        for(let i=0;i<left.length;i+=4){
          if(Math.abs(left[i]-right[i])>18&&left[i+3]>100)changes++;
          if(left[i+3]<120)continue;
          const offset=i/4,x=offset%w,y=Math.floor(offset/w);
          minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);
        }
        return changes>40&&maxX-minX>(maxY-minY)*1.21&&ctx.globalAlpha===1;
      }finally{ctx=previousCtx;w=previousWidth;h=previousHeight;}
    })()`),'The fort has an oblique profile and reacts to the scene light');
    await checkOffline(devtools,base);
    await evaluate("distance=5000;player.hp=1;player.hit=0;damage()");
    await eventually(()=>evaluate("bestDistance===5000&&localStorage.getItem(bestDistanceKey)==='5000'"),'distance record saved');
    assert(await evaluate(`(()=>{
      const previous=lastOpening;
      reset();
      if(lastOpening!==previous)return false;
      ui.go.click();
      return zoneIndex()!==previous&&lastOpening===zoneIndex()&&shuffle([previous],previous).length===1;
    })()`),'Menu resets preserve the last flown starting location, and the next launch avoids a repeat');
    await evaluate("distance=100;ui.pause.click();ui.flightExit.click()");
    assert(await evaluate("ui.flightExitDialog.open&&document.activeElement.value==='cancel'"),'Finishing a flight requires confirmation');
    await evaluate("ui.flightExitDialog.querySelector('[value=cancel]').click()");
    assert(await evaluate("mode==='paused'&&flightHistory.length===1"),'Cancel keeps the current flight');
    await evaluate("ui.flightExit.click();ui.flightExitDialog.querySelector('[value=finish]').click()");
    await eventually(()=>evaluate("flightLogged&&flightHistory[0].distance===100"),'shorter flight recorded');
    assert(await evaluate(`(()=>{
      const [returned,defeated]=JSON.parse(localStorage.getItem(flightHistoryKey));
      if(returned.end!=='returned'||defeated.end!=='shields')return false;
      if(returned.location!==currentZone().name||!zones.some(zone=>zone.name===defeated.location))return false;
      const {end,location,...legacy}=defeated;
      if(!validFlightEntry(legacy))return false;
      if(parseBackup(JSON.stringify(createBackup())).history[0].location!==returned.location)return false;
      renderFlightHistory();
      return ui.flightHistoryList.children[0].textContent.includes(returned.location)&&
        ui.flightHistoryList.children[0].textContent.includes('Возврат по команде')&&
        ui.flightHistoryList.children[1].textContent.includes('Щиты потеряны');
    })()`),'Flight history distinguishes voluntary return from lost shields and accepts old entries');
    assert(await evaluate(`(async()=>{
      const opened=new Promise(resolve=>ui.flightHistory.addEventListener("toggle",resolve,{once:true}));
      ui.flightHistory.open=true;await opened;
      const trigger=ui.flightHistoryList.querySelector('button');
      trigger.click();
      if(!ui.collection.open||collectionTab!=='enemy'||Number(ui.collectionZone.value)!==zoneIndex()||
        ui.collectionEffect.value!=='all'||ui.collectionCards.children.length!==localEnemies().shooters.length+2)return false;
      const closed=new Promise(resolve=>ui.collection.addEventListener('close',resolve,{once:true}));
      ui.collectionClose.click();await closed;
      const focused=document.activeElement===trigger;
      ui.flightHistory.open=false;
      ui.collectionBosses.click();
      return focused;
    })()`),'Flight history opens the correct enemy roster and restores keyboard focus');
    assert(await evaluate("bestDistance===5000&&ui.summaryBestDistance.textContent===('Рекорд '+numberFormat.format(5000)+' км')"),
      'Shorter flight preserves the distance record');
    assert(await evaluate(`(()=>{
      const balance=wallet.coins,crystals=wallet.crystals,xp=wallet.xp,score=best,record=bestDistance,entries=flightHistory.length;
      const opening=lastOpening;
      ui.collectionOpen.click();
      ui.collectionEnemies.click();ui.collectionZone.value='all';ui.collectionEffect.value='poison';renderCollection();
      const cards=[...ui.collectionCards.children];
      if(ui.collectionEffectFilter.hidden||!cards.length||cards.some(card=>!card.textContent.includes('☣ Яд')))return false;
      ui.collectionZone.value='0';renderCollection();
      if(ui.collectionCards.children.length||!ui.collectionCount.textContent.includes('нет противников'))return false;
      ui.collectionBosses.click();ui.collectionZone.value='7';renderCollection();
      if(!ui.collectionEffectFilter.hidden)return false;
      ui.collectionCards.querySelector('.practice-boss').click();
      if(mode!=='play'||trainingBoss!==7||boss.weapon!==7||ui.collection.open||lastOpening!==opening)return false;
      ui.pause.click();
      if(getComputedStyle(ui.trainingExit).display==='none')return false;
      ui.collectionOpen.click();
      const disabled=ui.collectionCards.querySelector('.practice-boss').disabled;
      ui.collectionClose.click();ui.go.click();
      boss.hp=0;update(.02);
      const safe=mode==='over'&&trainingWon&&ui.flightSummary.hidden&&wallet.coins===balance&&wallet.crystals===crystals&&wallet.xp===xp&&best===score&&bestDistance===record&&flightHistory.length===entries;
      const elapsed=ui.description.textContent.includes('Время боя 0:00');
      ui.trainingRetry.click();
      const retry=mode==='play'&&trainingBoss===7&&boss.weapon===7&&time===0&&ui.trainingRetry.hidden;
      player.hp=1;player.hit=0;damage();
      const repeatsAfterLoss=!ui.trainingRetry.hidden;
      ui.go.click();
      return disabled&&safe&&elapsed&&retry&&repeatsAfterLoss&&mode==='play'&&trainingBoss===null&&boss===null&&getComputedStyle(ui.trainingExit).display==='none';
    })()`),'Boss training starts from the collection and leaves ordinary flight progress intact');
    assert(await evaluate(`(async()=>{
      setMode('menu');
      const original=wallet.coins;
      const snapshot=JSON.parse(JSON.stringify(createBackup()));
      snapshot.wallet.coins=321;snapshot.best=901;
      async function selectBackup(content){
        const transfer=new DataTransfer();
        transfer.items.add(new File([content],'test.json',{type:'application/json'}));
        ui.backupUpload.files=transfer.files;
        await ui.backupUpload.onchange();
      }
      await selectBackup('broken');
      if(ui.backupDialog.open||wallet.coins!==original)return false;
      await selectBackup(JSON.stringify(snapshot));
      if(!ui.backupDialog.open||wallet.coins!==original||document.activeElement!==ui.backupCancel)return false;
      const credits=ui.backupCompare.tBodies[0].rows[0].cells;
      if(credits[1].textContent!==numberFormat.format(original)||credits[2].textContent!=='321')return false;
      const closed=new Promise(resolve=>ui.backupDialog.addEventListener('close',resolve,{once:true}));
      ui.backupCancel.click();await closed;
      if(wallet.coins!==original)return false;
      snapshot.music={0:{midiTempo:90},'boss:0':{midiHighpass:4000,midiTempo:110}};
      snapshot.interface={theme:'cyan',animatedBackground:false,controls:{touchMode:'auto',hudAlpha:76,autoStick:[48,82]}};
      await selectBackup(JSON.stringify(snapshot));
      ui.backupApply.click();
      const savedMix=JSON.parse(localStorage.getItem(zoneMusicKey));
      const {music,interface:appearance,...legacy}=createBackup();
      if(appearance.theme!=='cyan'||appearance.animatedBackground||document.body.dataset.touchMode!=='auto'||
        ui.hudAlpha.value!=='75'||localStorage.getItem(themeKey)!=='cyan'||
        JSON.parse(localStorage.getItem(preferencesKey)).autoStick.join()!=='48,82'||
        parseBackup(JSON.stringify(legacy)).interface!==undefined)return false;
      return !ui.backupDialog.open&&wallet.coins===321&&best===901&&JSON.parse(localStorage.getItem(walletKey)).coins===321&&
        zoneMix(0).midiTempo===90&&savedMix['boss:0'].midiHighpass===800&&
        zoneMix('boss:0').midiTempo===110&&parseBackup(JSON.stringify(legacy)).music===undefined;
    })()`),'Progress backups validate, require confirmation and write a verified replacement');
    assert(await evaluate(`(async()=>{
      await openMidiLibrary().then(db=>db.close());
      for(const [mode,name] of [['flight','custom-flight.mid'],['boss','custom-boss.mid']]){
        ui.midiPreviewMode.value=mode;
        const data=Uint8Array.from(atob(originalMidi[0].data),char=>char.charCodeAt(0));
        const transfer=new DataTransfer();
        transfer.items.add(new File([data],name,{type:'audio/midi'}));
        ui.midiUpload.files=transfer.files;
        await ui.midiUpload.onchange();
        if(!ui.midiTrack.textContent.includes(name))return false;
      }
      return true;
    })()`),'Uploading a boss MIDI uses a separate slot from flight music');
    assert(await evaluate(`(()=>{
      ui.midiPreviewMode.value='flight';ui.midiPreviewMode.onchange();
      ui.midiTempo.value=85;ui.midiTempo.oninput();
      ui.midiPreviewMode.value='boss';ui.midiPreviewMode.onchange();
      if(ui.midiTempo.value!=='110')return false;
      ui.midiTempo.value=115;ui.midiTempo.oninput();
      ui.midiDefaults.click();
      return zoneMix('boss:0').midiTempo===100&&zoneMix(0).midiTempo===85;
    })()`),'Each MIDI mode can adjust and reset its mix independently');
    assert(await evaluate(`(async()=>{
      const store=midiStorage;
      try{
        midiStorage=(...args)=>args[1]==='put'?Promise.reject(Error('Quota')):store(...args);
        ui.musicZone.value='1';ui.midiPreviewMode.value='flight';
        const data=Uint8Array.from(atob(originalMidi[1].data),char=>char.charCodeAt(0));
        const transfer=new DataTransfer();
        transfer.items.add(new File([data],'temporary.mid',{type:'audio/midi'}));
        ui.midiUpload.files=transfer.files;
        await ui.midiUpload.onchange();
        ui.midiPreviewMode.value='boss';ui.midiPreviewMode.onchange();
        ui.midiPreviewMode.value='flight';ui.midiPreviewMode.onchange();
        return customTracks.get(1)?.temporary&&ui.midiTrack.textContent.includes('Только до закрытия игры')&&!ui.midiExport.hidden;
      }finally{midiStorage=store;}
    })()`),'A MIDI track that cannot be stored stays visibly temporary and downloadable');
    await checkTouch(devtools,base);
    assert(await evaluate("!customTracks.has(1)"),'Temporary MIDI is absent after navigation');
    assert(await evaluate("zoneMix(0).midiTempo===85&&zoneMix('boss:0').midiTempo===100"),'The flight and boss mixes remain separate after reload');
    await eventually(()=>evaluate("customTracks.get(0)?.name==='custom-flight.mid'&&customTracks.get('boss:0')?.name==='custom-boss.mid'"),'both MIDI slots reload');
    assert(await evaluate(`(async()=>{
      ui.midiPreviewMode.value='boss';ui.midiPreviewMode.onchange();
      const createUrl=URL.createObjectURL,click=HTMLAnchorElement.prototype.click;
      let blob,filename;
      try{
        URL.createObjectURL=value=>{blob=value;return createUrl(value);};
        HTMLAnchorElement.prototype.click=function(){filename=this.download;};
        if(ui.midiExport.hidden)return false;
        ui.midiExport.click();
        if(filename!=='custom-boss.mid'||blob?.type!=='audio/midi')return false;
        const exported=new Uint8Array(await blob.arrayBuffer());
        const original=Uint8Array.from(atob(originalMidi[0].data),char=>char.charCodeAt(0));
        if(exported.length!==original.length||!exported.every((byte,index)=>byte===original[index]))return false;
      }finally{URL.createObjectURL=createUrl;HTMLAnchorElement.prototype.click=click;}
      await ui.midiRemove.onclick();
      if(!ui.midiExport.hidden)return false;
      const db=await openMidiLibrary();
      try{
        const rows=await midiStorage(db,'getAll');
        return !customTracks.has('boss:0')&&!rows.some(row=>row.index==='boss:0')&&rows.some(row=>row.index===0);
      }finally{db.close();}
    })()`),'Deleting boss music leaves the flight MIDI in storage');
    await checkAndroidLayout(devtools,new URL('/android/index.html',base).href);
    console.log('Browser smoke test passed: launch, fire, pause, hangar keyboard controls, offline play and Android layout.');
  }finally{
    devtools?.close();
    if(browser?.pid&&browser.exitCode===null&&browser.signalCode===null){
      const ended=once(browser,'exit');
      browser.kill();
      await ended;
    }
    server.closeAllConnections();
    if(server.listening)await new Promise(resolve=>server.close(resolve));
    await profile.remove();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
