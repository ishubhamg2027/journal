/* Keeps one device and one private GitHub folder in step.
   For every file a device remembers: local (what the person sees), base (the last copy this device and GitHub agreed on),
   sha (GitHub's name for that copy) and sent (saves whose reply has not come back yet).
   A change is anything in local that differs from base, so nothing depends on the two clocks agreeing, except when the very
   same field was changed in both places: then the later edit stays.
   A file is {docs:{id:entry}, at:{id:time of last edit}, by:{device:number of its last save}}. */
const Sync=(()=>{
const sort=x=>Array.isArray(x)?x.map(sort):x&&typeof x=='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,sort(x[k])])):x;
const eq=(a,b)=>a===b||JSON.stringify(sort(a))===JSON.stringify(sort(b));
const obj=x=>x&&typeof x=='object'&&!Array.isArray(x);
/* three way merge. late: true when the local edit is the newer one */
const merge=(b,l,r,late)=>{
  if(eq(l,r)||eq(r,b))return l;
  if(eq(l,b))return r;
  if(l===undefined)return r;      // deleted here, edited there: keep the edit
  if(r===undefined)return l;      // edited here, deleted there: keep the edit
  if(obj(l)&&obj(r)){const o={},B=obj(b)?b:{};for(const k of new Set([...Object.keys(r),...Object.keys(l)])){const v=merge(B[k],l[k],r[k],late);if(v!==undefined)o[k]=v}return o}
  return late?l:r};
const none=()=>({docs:{},at:{}});
const mergeFile=(b,l,r,far)=>{const o=none();
  for(const k of new Set([...Object.keys(r.docs),...Object.keys(l.docs)])){const v=merge(b.docs[k],l.docs[k],r.docs[k],!far&&(l.at[k]||0)>=(r.at[k]||0));
    if(v!==undefined){o.docs[k]=v;o.at[k]=Math.max(l.at[k]||0,r.at[k]||0)}}return o};
/* each copy lists the last save it holds from every device, so two copies can be compared without clocks:
   'new' holds everything the base holds, 'old' holds nothing beyond it, 'apart' misses some and adds some */
const versus=(a={},b={})=>{let more=false,less=false;for(const k of new Set([...Object.keys(a),...Object.keys(b)])){const x=a[k]||0,y=b[k]||0;if(x>y)more=true;if(x<y)less=true}return less?more?'apart':'old':'new'};
/* dev: {id, now(), names(), peek(file), update(file, rec=>result) one uninterrupted step, changed(file)}
   hub: {list() -> {file:sha}, get(file,sha) -> data, put(file,data,sha) -> {sha}|{conflict:true}} */
const run=async(dev,hub)=>{
  let L=await hub.list();
  for(const f of new Set([...Object.keys(L),...await dev.names()]))for(let n=0;;n++){
    if(n>6)throw Object.assign(Error('busy'),{code:'busy'});
    const was=await dev.peek(f),sha=L[f];if(sha&&was?.sha===sha&&was.base&&eq(was.local.docs,was.base.docs))break;
    const got=sha&&sha!==was?.sha?await hub.get(f,sha):null;
    if(got&&!obj(got.docs))throw Object.assign(Error('damaged '+f),{code:'damaged'});   // never merge something unreadable
    const s=await dev.update(f,r=>{r.local??=none();
      if(sha&&sha!==r.sha){
        // a save whose reply was lost: each device signs its saves, so the file itself says whether it arrived
        const mine=(r.sent||[]).find(x=>x.by[dev.id]===got.by?.[dev.id]),B=mine||r.base,v=versus(got.by,B?.by);
        if(v!='old'){
          const m=mergeFile(v=='apart'?none():B||none(),r.local,got,!B&&f=='core'),ch=!eq(m.docs,r.local.docs);
          r.local=m;r.base=v=='apart'?{...got,by:{...B.by,...got.by,[dev.id]:B.by?.[dev.id]||0}}:got;r.sent=[];r.sha=sha;if(ch)r.ch=1}}
      const ch=r.ch;delete r.ch;
      // an older copy, or no file where there was one: usually GitHub catching up, and then this save is refused and
      // the list is read again. If the file was really put back or removed, this fills it with what the device holds.
      const lost=r.base&&sha!==r.sha;r.base??=none();
      if(!lost&&eq(r.local.docs,r.base.docs))return{ch};
      r.n=(r.n||0)+1;const out={docs:{...r.local.docs},at:{...r.local.at},   // own maps: a later edit must not reach into this copy
        by:{...r.base.by,[dev.id]:r.n}};
      r.sent=[...(r.sent||[]),out].slice(-12);return{ch,out:structuredClone(out)}});
    if(s.ch)dev.changed?.(f);
    if(!s.out)break;
    const w=await hub.put(f,s.out,sha);
    if(w.conflict){L=await hub.list();continue}
    await dev.update(f,r=>{r.base=s.out;r.sha=w.sha;r.sent=[]});break}};
return{run,merge,mergeFile,none,eq}})();
if(typeof module!='undefined')module.exports=Sync;
