/* Where the journal lives: a database on this device, kept in step with one private GitHub folder.
   app.js talks to it through a small store: collection(name).onSnapshot, doc(name/id).set and .delete. */
(()=>{
const $=s=>document.querySelector(s),mem=new Map,subs=[],J=window.Journal={mode:'',err:'',last:0,busy:false,onstate:null};
let idb,me='',conn=null,timer=0,first=0,nap=0,again=false;
/* ---------- on this device ---------- */
const open=()=>new Promise((ok,no)=>{const r=indexedDB.open('journal',1);r.onupgradeneeded=()=>{r.result.createObjectStore('files');r.result.createObjectStore('meta')};r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);r.onblocked=()=>no(Error('blocked'))});
const step=(st,mode,fn)=>new Promise((ok,no)=>{const t=idb.transaction(st,mode,{durability:'strict'});let q;t.oncomplete=()=>ok(q?.result);t.onerror=t.onabort=()=>no(t.error||Error('store'));q=fn(t.objectStore(st))});
const getm=k=>step('meta','readonly',s=>s.get(k)),setm=(k,v)=>step('meta','readwrite',s=>v===undefined?s.delete(k):s.put(v,k));
/* read, change and write one file in a single step, so two windows can never undo each other */
const update=(f,fn)=>{let out,rec,er;return step('files','readwrite',s=>{const g=s.get(f);g.onsuccess=()=>{try{rec=g.result||{};out=fn(rec);s.put(rec,f)}catch(e){er=e;s.transaction.abort()}}}).then(()=>{mem.set(f,rec.local||Sync.none());return out},e=>{throw er||e})};
const bus='BroadcastChannel'in window?new BroadcastChannel('journal'):null;
const show=f=>subs.filter(s=>s.f==f).forEach(s=>s.fn({docs:Object.entries(mem.get(f)?.docs||{}).map(([id,d])=>({id,data:()=>d})),metadata:{fromCache:false}}));
if(bus)bus.onmessage=async e=>{if(e.data.f){mem.set(e.data.f,(await step('files','readonly',s=>s.get(e.data.f)))?.local||Sync.none());show(e.data.f)}else if(e.data.reload)location.reload()};
const changed=f=>{show(f);bus?.postMessage({f})};
const edit=(p,v,was)=>{const[f,id]=p.split('/').slice(-2);return update(f,r=>{const L=r.local??=Sync.none(),cur=L.docs[id];
  // something may have arrived from the other device since the screen was drawn: keep both changes
  const now=v===null?undefined:Sync.merge(was,v,cur,true);if(now===undefined){delete L.docs[id];delete L.at[id]}else{L.docs[id]=now;L.at[id]=Date.now()}})
  .then(()=>{setTimeout(()=>changed(f),30);soon()})};
const db={collection:p=>({onSnapshot(fn){const s={f:p.split('/').pop(),fn};subs.push(s);setTimeout(()=>show(s.f));return()=>subs.splice(subs.indexOf(s),1)}}),doc:p=>({set:(v,was)=>edit(p,v,was),delete:()=>edit(p,null)})};
/* ---------- GitHub ---------- */
const fail=(code,x)=>Object.assign(Error(code),{code,...x});
const call=async(path,o={},key=conn.key)=>{let r;try{r=await fetch('https://api.github.com'+path,{...o,cache:'no-store',headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+key,'X-GitHub-Api-Version':'2022-11-28'}})}catch{throw fail('offline')}
  if(r.status==401)throw fail('key');
  if(r.status==429||r.status==403&&(r.headers.get('x-ratelimit-remaining')=='0'||r.headers.get('retry-after')))throw fail('wait',{ms:1e3*(+r.headers.get('retry-after')||300)});
  if(r.status>=500)throw fail('offline');return r};
const b64=t=>{const u=new TextEncoder().encode(t);let s='';for(let i=0;i<u.length;i+=32768)s+=String.fromCharCode(...u.subarray(i,i+32768));return btoa(s)},un64=t=>new TextDecoder().decode(Uint8Array.from(atob(t.replace(/\s/g,'')),c=>c.charCodeAt(0)));
const phone=/iPhone|iPad|Android/.test(navigator.userAgent),device=phone?'phone':'computer';
const at=c=>`/repos/${c.owner}/${c.repo}`;
const hub={
  async list(){const r=await call(at(conn)+'/contents/data');if(r.status==404)return{};if(!r.ok)throw fail('denied');return Object.fromEntries((await r.json()).filter(x=>x.type=='file'&&/^(core|(items|notes|days)-\d{4}(q\d)?)\.json$/.test(x.name)).map(x=>[x.name.slice(0,-5),x.sha]))},
  async get(f,sha){const r=await call(at(conn)+'/git/blobs/'+sha);if(!r.ok)throw fail('denied');try{return JSON.parse(un64((await r.json()).content))}catch{throw fail('damaged')}},
  async put(f,d,sha){const r=await call(at(conn)+`/contents/data/${f}.json`,{method:'PUT',body:JSON.stringify({message:'Saved from the '+device,content:b64(JSON.stringify(d)),...(sha?{sha}:{})})});if(r.status==409||r.status==422)return{conflict:true};if(!r.ok)throw fail('denied');return{sha:(await r.json()).content.sha}}};
const dev={get id(){return me},names:()=>step('files','readonly',s=>s.getAllKeys()),peek:f=>step('files','readonly',s=>s.get(f)),update,changed};
const tell=()=>{J.onstate?.()};
const sync=async()=>{if(!conn)return;clearTimeout(timer);timer=first=0;if(J.busy){again=true;return}if(Date.now()<nap)return later(nap-Date.now()+500);
  const go=async()=>{J.busy=true;tell();try{await Sync.run(dev,hub);J.err='';J.last=Date.now();await setm('last',J.last)}catch(e){J.err=e.code||'offline';if(e.ms)nap=Date.now()+e.ms}finally{J.busy=false;tell()}};
  // one window at a time; the others are told what changed
  await(navigator.locks?navigator.locks.request('journal-sync',{ifAvailable:true},l=>l?go():later(5e3)):go());
  if(again){again=false;later(500)}else if(!document.hidden)later(J.err?6e4:45e3)};
const later=ms=>{clearTimeout(timer);timer=setTimeout(sync,ms)};
/* a few seconds after the last change, and never later than twenty seconds after the first */
const soon=()=>{if(!conn)return;first||=Date.now();J.dirty=true;later(Math.max(300,Math.min(3500,first+2e4-Date.now())))};
document.addEventListener('visibilitychange',()=>setTimeout(sync,document.hidden?350:50));addEventListener('online',sync);
const link=async(key,where)=>{key=key.trim();where=where.trim().replace(/^https:\/\/github\.com\//,'').replace(/\/$/,'')||'journal-data';if(!/^[\w.-]+(\/[\w.-]+)?$/.test(where))throw fail('name');if(!/^[\w-]{20,}$/.test(key))throw fail('key');
  const u=await call('/user',{},key);if(!u.ok)throw fail('key');const login=(await u.json()).login,[owner,repo]=where.includes('/')?where.split('/'):[login,where],c={key,owner,repo};
  const r=await call(at(c),{},key);if(!r.ok)throw fail('folder',{owner,repo});if((await r.json()).private!==true)throw fail('public');
  // write one small file, to be sure the key may save
  const g=await call(at(c)+'/contents/journal.json',{},key),old=g.ok?(await g.json()).sha:undefined,w=await call(at(c)+'/contents/journal.json',{method:'PUT',body:JSON.stringify({message:'Connected a '+device,content:b64('{"journal":1}\n'),...(old?{sha:old}:{})})},key);
  if(!w.ok&&w.status!=409)throw fail('read');
  if(conn&&(conn.owner!=c.owner||conn.repo!=c.repo))for(const f of await dev.names())await update(f,r=>{delete r.base;delete r.sha;r.sent=[]});
  conn=c;await setm('conn',c);J.mode='sync';J.where=owner+'/'+repo;nap=0;await sync();if(J.err)throw fail(J.err)};
const WHY={offline:'GitHub could not be reached. Check the connection and try again.',key:'GitHub does not accept this key. Copy the whole key and try again.',name:'That folder name does not look right.',folder:'This key cannot open a folder with that name. Check the name, and that the key was given access to it.',public:'That folder is public, so anyone could read your journal. Make it private on GitHub first.',read:'This key can read but not save. On GitHub, set its Contents permission to “Read and write”.',denied:'This key can read but not save. On GitHub, set its Contents permission to “Read and write”.',damaged:'One file on GitHub cannot be read. Nothing was changed on this device.',wait:'GitHub asked for a pause. Try again in a few minutes.',busy:'The other device is saving right now. Try again in a minute.'};
Object.assign(J,{sync,why:()=>WHY[J.err]||'',key:()=>conn?.key,phone,
  async leave(){conn=null;clearTimeout(timer);await setm('conn');await setm('solo',1);J.mode='solo';J.err='';tell()},
  open(start){const g=$('#gate');g.hidden=false;g.classList.toggle('mid',!start);$('#gsolo').textContent=start?'Use it on this device only for now':'Cancel';$('#gerr').textContent='';$('#gkey').value='';if(conn)$('#gdir').value=conn.owner+'/'+conn.repo;$('#gkey').focus();
    return new Promise(done=>{$('#gsolo').onclick=async()=>{if(start){await setm('solo',1);J.mode='solo'}g.hidden=true;done()};
      $('#gform').onsubmit=async e=>{e.preventDefault();const b=$('#ggo');if(b.disabled)return;b.disabled=true;b.textContent='Connecting';$('#gerr').textContent='';try{await link($('#gkey').value,$('#gdir').value);$('#gkey').value='';g.hidden=true;tell();done()}catch(x){$('#gerr').textContent=WHY[x.code]||'That did not work. Try again.'}b.disabled=false;b.textContent='Connect'}})},
  /* the phone opens its share sheet, the computer downloads */
  async save({filename,data}){const f=new File([data],filename,{type:'application/json'});if(phone&&navigator.canShare?.({files:[f]}))return navigator.share({files:[f]});const a=document.createElement('a');a.href=URL.createObjectURL(f);a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),6e4)}});
window.claude={use:async n=>({db,user:{id:async()=>'me'},downloads:{save:J.save}})[n]||null};
(async()=>{
  try{idb=await open();idb.onversionchange=()=>idb.close();me=await getm('id');if(!me){me=crypto.randomUUID().slice(0,8);await setm('id',me)}
    for(const f of await dev.names())mem.set(f,(await dev.peek(f)).local||Sync.none());conn=await getm('conn')||null;J.last=await getm('last')||0;J.mode=conn?'sync':await getm('solo')?'solo':'';J.where=conn?conn.owner+'/'+conn.repo:''}
  catch(e){$('#gate').hidden=false;$('#gate').innerHTML='<div class="pop2 blue"><h2>The journal cannot save here</h2><p>This browser is not letting it keep entries on this device. Private windows do this. Open it in a normal window.</p></div>';return}
  navigator.storage?.persist?.().catch(()=>{});
  if(!J.mode)await J.open(true);
  const s=document.createElement('script');s.src='app.js';document.body.append(s);sync();
  if('serviceWorker'in navigator&&!window.NOSW){const had=navigator.serviceWorker.controller,w=await navigator.serviceWorker.register('sw.js').catch(()=>null);
    // a newer version that finished downloading last time takes over now, while nothing is being typed
    if(w?.waiting&&had){navigator.serviceWorker.addEventListener('controllerchange',()=>location.reload(),{once:true});w.waiting.postMessage('go')}}})();
})();
