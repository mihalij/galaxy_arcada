const fs = require('node:fs');
const path = require('node:path');
const ticksPerBeat = 480;
const scales = {
  minor:[0,2,3,5,7,8,10],
  dorian:[0,2,3,5,7,9,10],
  major:[0,2,4,5,7,9,11],
  lydian:[0,2,4,6,7,9,11],
  phrygian:[0,1,3,5,7,8,10]
};
// Each cue has its own meter, tempo, patches, harmonic route, and two motifs.
const cues = [
 ['Пыль на обшивке','dust-on-the-hull',48,'dorian',76,4,[10,88,33,45],[0,3,5,4],[[0,0],[3,4],[6,2],[9,1],[13,5]],[[0,4],[4,2],[7,6],[12,3]],'pulse'],
 ['Ионные приливы','ion-tides',50,'minor',83,3,[80,91,38,11],[0,5,2,6],[[0,2],[2,5],[6,7],[8,6],[12,4]],[[0,0],[4,2],[9,8],[13,7]],'orbit'],
 ['Свет за кольцами','beyond-the-rings',52,'lydian',89,4,[72,48,32,8],[0,1,4,2],[[0,0],[4,3],[7,5],[10,7],[14,6]],[[0,2],[2,4],[6,9],[10,8],[13,5]],'flow'],
 ['Осколки Оберона','oberon-fragments',45,'phrygian',81,5,[24,52,35,12],[0,1,5,3],[[0,0],[2,1],[5,4],[9,2],[11,1],[14,0]],[[1,4],[4,6],[7,7],[12,2],[15,1]],'pulse'],
 ['Холодный горизонт','cold-horizon',55,'major',68,3,[8,49,32,75],[0,5,3,4],[[0,4],[5,2],[9,7],[13,6]],[[0,0],[3,1],[5,3],[10,5],[14,4]],'float'],
 ['Сигналы из Нокса','nox-signals',43,'phrygian',71,4,[71,90,38,10],[0,6,1,5],[[0,0],[4,1],[7,3],[12,7]],[[0,4],[3,7],[8,5],[13,1]],'orbit'],
 ['Марш пепельных звёзд','march-of-ash-stars',46,'minor',96,4,[60,48,35,13],[0,3,5,6],[[0,0],[2,0],[5,4],[8,5],[12,2],[14,6]],[[0,7],[4,5],[6,4],[10,3],[14,2]],'march'],
 ['За створками врат','through-the-gates',53,'lydian',84,4,[16,54,32,14],[0,4,1,3],[[0,0],[5,4],[8,7],[12,9],[14,8]],[[0,6],[3,8],[6,10],[9,7],[13,4]],'flow'],
 ['Ток высокого неба','high-sky-current',47,'dorian',101,5,[81,89,38,9],[0,2,3,4],[[0,0],[2,4],[4,6],[7,5],[9,2],[12,4]],[[0,7],[3,7],[5,9],[8,4],[12,6],[15,2]],'pulse'],
 ['Обратная сторона материи','antimatter-bloom',44,'phrygian',70,4,[11,92,39,66],[0,1,4,2],[[1,0],[6,1],[10,6],[14,4]],[[0,7],[4,6],[7,4],[11,1],[14,3]],'float'],
 ['Огни пустых доков','empty-dock-lights',49,'major',87,4,[4,18,34,25],[0,2,3,5],[[0,4],[2,2],[6,0],[9,2],[12,5]],[[0,8],[3,9],[7,6],[10,4],[15,2]],'march'],
 ['За линией орбиты','past-zero-orbit',51,'minor',78,3,[75,88,32,11],[0,5,6,2],[[0,7],[4,4],[6,2],[10,3],[13,1]],[[0,0],[5,4],[8,6],[12,9]],'orbit'],
 ['Грани Атласа','atlas-prisms',50,'lydian',91,4,[12,98,33,72],[0,1,4,3],[[0,0],[3,3],[5,6],[8,8],[11,7],[14,5]],[[0,4],[2,7],[6,10],[8,9],[12,8]],'flow'],
 ['Медный свет','copper-sunlight',45,'major',99,4,[56,50,35,10],[0,3,1,4],[[0,0],[2,2],[5,4],[7,5],[10,7],[14,9]],[[0,7],[2,6],[4,5],[8,3],[12,2]],'march'],
 ['Сапфировая глубина','sapphire-depths',46,'dorian',73,5,[73,48,34,9],[0,3,1,5],[[0,0],[4,2],[8,5],[11,6],[14,4]],[[0,7],[3,9],[7,11],[11,7],[15,5]],'orbit'],
 ['Последний сад комет','comet-gardens',48,'lydian',86,3,[14,52,32,24],[0,3,5,1],[[0,0],[3,2],[5,3],[8,7],[12,4],[15,3]],[[0,5],[2,7],[6,10],[9,8],[13,6]],'flow']
];


// Boss cues use their own themes and matching instrumentation rather than speeding up the flight cues.
const battles=[
 ['Осада Каменного титана','stone-titan',43,'phrygian',108,4,[57,52,34,13],[0,1,6,0],[[0,0],[2,0],[5,4],[8,1],[10,0],[13,6]],[[0,4],[3,4],[6,5],[10,1],[13,0]],'march'],
 ['Катушка Грозового спрута','storm-octopus',45,'dorian',119,5,[81,89,38,10],[0,3,1,4],[[0,2],[2,6],[4,2],[7,7],[9,4],[12,8],[14,6]],[[0,9],[3,6],[5,8],[8,4],[11,7],[14,3]],'pulse'],
 ['Перехват Авроры','aurora-sentinel',47,'lydian',112,4,[73,50,33,8],[0,4,1,2],[[0,0],[2,3],[5,5],[7,7],[10,3],[13,4]],[[0,6],[2,7],[5,9],[8,7],[12,3]],'flow'],
 ['Клин Оберона','obsidian-watch',41,'phrygian',107,5,[29,48,35,12],[0,4,1,5],[[0,1],[3,0],[5,4],[7,0],[10,6],[13,1]],[[0,4],[3,6],[6,1],[8,3],[12,0]],'march'],
 ['Ледяной приговор','ice-crown',50,'minor',104,3,[9,49,32,14],[0,5,4,6],[[0,7],[2,4],[5,2],[8,1],[11,4],[14,0]],[[0,8],[3,6],[6,5],[10,3],[13,1]],'orbit'],
 ['Охота Тени Нокса','nox-shadow',40,'phrygian',114,4,[71,90,38,11],[0,6,1,4],[[0,0],[2,1],[4,0],[7,3],[10,7],[14,6]],[[0,4],[2,1],[5,7],[9,6],[12,0],[14,1]],'pulse'],
 ['Залп Багрового линкора','crimson-battleship',42,'minor',122,4,[60,61,35,47],[0,5,6,4],[[0,0],[2,0],[4,0],[7,4],[10,7],[12,6],[14,4]],[[0,5],[3,4],[5,5],[8,7],[11,9],[14,4]],'march'],
 ['Закрытие звёздных врат','gate-keeper',48,'dorian',109,4,[19,54,32,14],[0,2,3,4],[[0,7],[3,4],[6,6],[8,7],[11,2],[14,4]],[[0,9],[2,7],[6,6],[10,4],[13,2]],'march'],
 ['Грозовое ядро','storm-generator',44,'phrygian',132,5,[80,90,38,81],[0,1,3,6],[[0,1],[2,4],[4,0],[6,4],[8,6],[10,5],[12,3],[14,1]],[[0,7],[3,7],[5,4],[8,8],[11,7],[13,4]],'pulse'],
 ['Коллапс звезды','collapsar',38,'phrygian',96,4,[11,92,39,67],[0,1,4,2],[[0,0],[4,1],[6,4],[9,6],[13,0]],[[0,7],[3,6],[5,4],[8,3],[12,1]],'orbit'],
 ['Команда «Огонь»','admiral-flagship',45,'minor',116,4,[56,59,34,16],[0,4,5,3],[[0,0],[3,4],[4,4],[7,7],[9,4],[12,8],[14,7]],[[0,5],[2,7],[5,9],[8,7],[10,6],[13,4]],'march'],
 ['Нулевая блокада','zero-observer',46,'phrygian',112,3,[10,88,38,81],[0,1,6,4],[[0,1],[2,4],[4,6],[7,4],[9,1],[12,7],[14,6]],[[0,0],[4,1],[6,3],[9,5],[13,4]],'orbit'],
 ['Три грани Тетрарха','atlas-tetrarch',48,'lydian',125,4,[12,98,33,73],[0,2,1,4],[[0,0],[2,3],[4,6],[6,8],[9,5],[12,7],[14,3]],[[0,7],[3,10],[5,9],[7,8],[11,6],[13,4]],'flow'],
 ['Корональный удар','heliostat',42,'dorian',127,4,[62,50,35,16],[0,3,5,4],[[0,0],[2,2],[4,4],[7,6],[9,7],[12,6],[14,5]],[[0,7],[2,4],[5,5],[8,9],[11,8],[13,4]],'march'],
 ['Прилив Левиафана','sapphire-leviathan',41,'dorian',111,5,[70,48,34,10],[0,1,5,3],[[0,0],[3,4],[5,5],[8,6],[10,5],[13,2]],[[0,5],[2,9],[5,8],[7,7],[10,3],[14,1]],'orbit'],
 ['Падение комет','comet-architect',46,'minor',128,3,[14,52,38,25],[0,5,3,6],[[0,7],[2,5],[4,4],[6,2],[8,0],[11,4],[13,7]],[[0,9],[3,7],[6,5],[8,6],[11,8],[13,6]],'pulse']
];

function variable(value){
  const bytes=[value&127];
  while((value>>=7)>0)bytes.unshift((value&127)|128);
  return Buffer.from(bytes);
}
function chunk(signature,body){
  const size=Buffer.alloc(4);
  size.writeUInt32BE(body.length);
  return Buffer.concat([Buffer.from(signature,'ascii'),size,body]);
}
function note(events,ch,start,length,key,velocity){
  const tick=Math.round(start),end=Math.max(tick+1,Math.round(start+length));
  events.push({tick,data:[0x90|ch,key,velocity]}, {tick:end,data:[0x80|ch,key,0]});
}
function meta(type,text){
  const bytes=Buffer.from(text);
  return [255,type,...variable(bytes.length),...bytes];
}
function track(events,end){
  events.sort((a,b)=>a.tick-b.tick);
  let previous=0;
  const parts=[];
  for(const {tick,data} of events){
    parts.push(variable(tick-previous),Buffer.from(data));
    previous=tick;
  }
  parts.push(variable(Math.max(end-previous,0)),Buffer.from([255,47,0]));
  return chunk('MTrk',Buffer.concat(parts));
}
function compose(cue){
  const [title,,root,mode,bpm,meter,programs,harmony,motif,answer,style]=cue;
  const scale=scales[mode],barTicks=meter*ticksPerBeat,sections=4,total=barTicks*4*sections;
  const pitch=degree=>root+scale[(degree%7+7)%7]+12*Math.floor(degree/7);
  const event=(tick,...data)=>({tick,data});
  const tempo=value=>{
    const us=Math.round(60e6/value);
    return [255,81,3,us>>16,(us>>8)&255,us&255];
  };
  const conductor=[
    {tick:0,data:meta(3,title)},
    event(0,...tempo(bpm)),
    event(0,255,88,4,meter,2,24,8),
    event(barTicks*8,...tempo(bpm+(style==='float'?3:5))),
    event(barTicks*12,...tempo(bpm))
  ];
  const parts=programs.map((program,index)=>[
    {tick:0,data:meta(3,['Lead','Harmony','Bass','Countermelody'][index])},
    event(0,0xc0|index,program),
    event(0,0xb0|index,7,[105,63,86,64][index]),
    event(0,0xb0|index,10,[64,48,64,80][index])
  ]);
  const drums=[{tick:0,data:meta(3,'Percussion')},event(0,0xb9,7,69)];
  for(let n=0;n<16;n++){
    const section=Math.floor(n/4),bar=n%4,at=n*barTicks;
    const chord=section===2?[harmony[1],harmony[3],harmony[2],4][bar]:harmony[bar];
    const pad=section===2?[0,4,6]:[0,2,4];
    for(const [i,tone] of pad.entries()){
      note(parts[1],1,at+i*18,barTicks*.88-i*18,pitch(chord+tone)+(i===0?0:12),51+i*3);
    }
    const bass=style==='float'?[[0,0,.8]]:style==='march'?[[0,0,.22],[.26,0,.13],[.52,4,.19],[.77,0,.19]]:[[0,0,.42],[.55,4,.16],[.77,0,.17]];
    for(const [offset,degree,length] of bass)note(parts[2],2,at+offset*barTicks,length*barTicks,pitch(chord+degree)-12,offset===0?87:65);
    const phrase=bar===3||section===2?answer:motif;
    for(const [i,[position,degree]] of phrase.entries()){
      const next=phrase[i+1]?.[0]??16;
      const span=(next-position)/16*barTicks;
      const step=n===15&&i===phrase.length-1?0:degree+(bar===1?2:0)+(section===2&&i%3===0?7:0);
      if(section===1&&i===1)continue;
      note(parts[0],0,at+position/16*barTicks,span*(style==='pulse'?.72:.91),pitch(chord+step)+12,(i===0?94:79)+(section===2?6:0));
    }
    if(section!==0||style==='flow'){
      const accents=style==='flow'?[1,5,9,13]:style==='orbit'?[3,10,14]:[4,11];
      for(const [i,pos] of accents.entries())note(parts[3],3,at+pos/16*barTicks,barTicks*.15,pitch(chord+[4,6,2,7][i])+12,section===2?76:62);
    }
    if(style!=='float'&&(section>0||style==='march')){
      note(drums,9,at,64,36,style==='march'?90:71);
      note(drums,9,at+barTicks*.52,65,style==='orbit'?45:38,61);
      if(style==='pulse'||style==='march'){
        for(const pos of [.23,.39,.73,.89])note(drums,9,at+barTicks*pos,45,42,45+(pos<.4?5:0));
      }
    }
  }
  const header=Buffer.alloc(6);
  header.writeUInt16BE(1,0);
  header.writeUInt16BE(6,2);
  header.writeUInt16BE(ticksPerBeat,4);
  return Buffer.concat([chunk('MThd',header),...([conductor,...parts,drums].map(events=>track(events,total)))]);
}

function soundtrackEntries(){
  return [
    ['originalMidiSoundtrack',cues,''],
    ['bossMidiSoundtrack',battles,'boss-']
  ].map(([id,songs,prefix])=>[id,songs.map((cue,index)=>({
    name:cue[0],
    filename:prefix+String(index+1).padStart(2,'0')+'-'+cue[1]+'.mid',
    data:compose(cue).toString('base64')
  }))]);
}

function writeSoundtrack(destination){
  const file=path.join(__dirname,'dist','index.html');
  let html=fs.readFileSync(file,'utf8');
  if(destination)fs.mkdirSync(destination,{recursive:true});
  for(const [id,entries] of soundtrackEntries()){
    if(destination){
      for(const entry of entries)fs.writeFileSync(path.join(destination,entry.filename),Buffer.from(entry.data,'base64'));
    }
    const tagged='<script id="'+id+'" type="application/json">\n[\n'+entries.map(entry=>JSON.stringify(entry)).join(',\n')+'\n]\n</script>';
    const marker='<script>\nconst ui =';
    const start=html.indexOf('<script id="'+id+'"');
    if(start>=0){
      const end=html.indexOf('</script>',start)+'</script>'.length;
      html=html.slice(0,start)+tagged+html.slice(end);
    }else if(html.includes(marker))html=html.replace(marker,tagged+'\n'+marker);
    else throw Error('Missing soundtrack insertion point');
  }
  fs.writeFileSync(file,html);
  console.log('Wrote '+(cues.length+battles.length)+' original MIDI cues');
}
if(require.main===module)writeSoundtrack(process.argv[2]);
module.exports={soundtrackEntries};
