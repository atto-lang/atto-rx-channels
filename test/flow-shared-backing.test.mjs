// Abstract immutable backing allocation accounting; no actual allocator or guest proof.
import test from 'node:test';
import assert from 'node:assert/strict';

function initial(){return {next:0,bytes:0,active:[true,true],credits:[0,0],granted:[0,0],revoked:[0,0],spent:[0,0],allocs:[],leases:[]}}

function copy(x){return JSON.parse(JSON.stringify(x))}

function release(t,l,mutant=""){
 l.state="released";const a=t.allocs[l.alloc];a.refs--;
 if(a.refs===0||mutant==="early_free"){if(!a.freed){a.freed=true;t.bytes-=a.size}}
}

function successors(s,c,mutant=""){
 const out=[];function add(name,fn){const t=copy(s);fn(t);out.push({name,state:t})}
 for(let i=0;i<2;i++){
  if(s.active[i]&&s.granted[i]<c.grants&&s.credits[i]<c.credits)add("grant:"+i,t=>{t.granted[i]++;t.credits[i]++});
  if(s.active[i])add("cancel:"+i,t=>{
    t.active[i]=false;t.revoked[i]+=t.credits[i];t.credits[i]=0;
    for(const l of t.leases)if(l.sub===i&&l.state==="queued"){t.revoked[i]++;release(t,l,mutant)}
  });
 }
 const targets=[0,1].filter(i=>s.active[i]);
 if(s.next<c.items.length&&targets.length&&targets.every(i=>s.credits[i]>0&&s.leases.filter(l=>l.sub===i&&l.state==="queued").length<c.slots)&&s.bytes+c.items[s.next]<=c.bytes){
  add("publish",t=>{
   const id=t.next++,size=c.items[id];t.bytes+=size;t.allocs.push({id,size,refs:targets.length,freed:false});
   for(const i of targets){t.credits[i]--;t.leases.push({id:t.leases.length,alloc:id,sub:i,state:"queued"})}
  });
 }
 for(const l of s.leases){
  if(l.state==="queued"&&s.active[l.sub]&&s.leases.filter(x=>x.sub===l.sub&&x.state==="observed").length<c.flight&&s.leases.filter(x=>x.sub===l.sub&&x.state==="queued")[0].id===l.id)
    add("observe:"+l.id,t=>{t.leases[l.id].state="observed";t.spent[l.sub]++});
  if(l.state==="observed")add("ack:"+l.id,t=>release(t,t.leases[l.id],mutant));
  if(l.state==="released"&&mutant==="duplicate_ack")add("duplicate_ack:"+l.id,t=>release(t,t.leases[l.id]));
 }
 return out;
}

function invariant(s,c){
 const need=(ok,msg)=>{if(!ok)throw Error(msg)};
 need(s.next===s.allocs.length&&s.next<=c.items.length,"allocation identity");
 let reconstructed=0;
 for(const a of s.allocs){
  const refs=s.leases.filter(l=>l.alloc===a.id&&l.state!=="released").length;
  need(a.refs===refs,"reference count mismatch");
  need(a.freed===(refs===0),"physical lifetime mismatch");
  if(refs)reconstructed+=a.size;
  const branches=s.leases.filter(l=>l.alloc===a.id).map(l=>l.sub);
  need(branches.length===new Set(branches).size,"duplicate branch lease");
 }
 need(s.bytes===reconstructed&&s.bytes>=0&&s.bytes<=c.bytes,"backing byte accounting");
 need(s.leases.every((l,i)=>l.id===i&&l.alloc>=0&&l.alloc<s.allocs.length),"lease identity");
 for(let i=0;i<2;i++){
  const q=s.leases.filter(l=>l.sub===i&&l.state==="queued").length;
  const f=s.leases.filter(l=>l.sub===i&&l.state==="observed").length;
  need(s.credits[i]>=0&&s.credits[i]<=c.credits&&s.granted[i]<=c.grants,"credit bound");
  need(s.granted[i]===s.credits[i]+q+s.spent[i]+s.revoked[i],"credit conservation");
  need(q<=c.slots&&f<=c.flight,"branch bounds");
  if(!s.active[i])need(!q&&!s.credits[i],"cancelled branch queued");
 }
}

function explore(c,mutant=""){
 const first=initial(),q=[first],seen=new Set([JSON.stringify(first)]);let edges=0,shared=0,finalReleases=0;
 for(let i=0;i<q.length;i++){
  const s=q[i];invariant(s,c);
  for(const {name,state:t} of successors(s,c,mutant)){
   edges++;invariant(t,c);
   if(name==="publish"&&t.allocs.at(-1).refs===2)shared++;
   if(t.allocs.filter(a=>a.freed).length>s.allocs.filter(a=>a.freed).length)finalReleases++;
   for(const a of s.allocs)if(a.freed&&!t.allocs[a.id].freed)throw Error("allocation resurrection");
   const k=JSON.stringify(t);if(!seen.has(k)){seen.add(k);q.push(t)}
  }
 }
 return {states:seen.size,edges,shared,finalReleases};
}

function verify(){
 const result={configs:0,states:0,edges:0,shared:0,finalReleases:0};
 for(const bytes of [1,2,3])for(const slots of [1,2])for(const flight of [1,2])for(const credits of [1,2]){
  const r=explore({bytes,slots,flight,credits,grants:2,items:[1,2]});result.configs++;for(const k of Object.keys(r))result[k]+=r[k];
 }
 return result;
}

test('shared backing: physical charge remains until the last branch lease retires',()=>assert.deepEqual(verify(),{"configs":24,"states":8936,"edges":18440,"shared":120,"finalReleases":5220}));

test('negative controls detect premature free and duplicate acknowledgment',()=>{
const c={"bytes":3,"slots":2,"flight":2,"credits":2,"grants":2,"items":[1,2]};
assert.throws(()=>explore(c,'early_free'),/physical lifetime mismatch/);
assert.throws(()=>explore(c,'duplicate_ack'),/reference count mismatch/);
});

// Conditional drain proof: only cancel/ACK transitions after shutdown begins.
// The natural-number rank counts active subscribers plus live leases.
function drainRank(s){return s.active.filter(Boolean).length+s.leases.filter(l=>l.state!=="released").length}

function checkDrainReachability(c,mutant=""){
 const first=initial(),q=[first],seen=new Set([JSON.stringify(first)]);let checked=0,drainEdges=0,maxRank=0;
 for(let i=0;i<q.length;i++){
  const s=q[i],rank=drainRank(s),all=successors(s,c);
  maxRank=Math.max(maxRank,rank);checked++;
  const drain=all.filter(x=>x.name.startsWith("cancel:")||x.name.startsWith("ack:")).filter(x=>mutant!=="lost_ack"||!x.name.startsWith("ack:"));
  if(rank>0&&!drain.length)throw Error("nonquiescent state has no drain transition");
  if(rank===0&&(s.bytes!==0||s.allocs.some(a=>!a.freed)||s.credits.some(x=>x!==0)))throw Error("zero rank retains resource");
  for(const {state:t} of drain){drainEdges++;if(drainRank(t)>=rank)throw Error("drain does not decrease rank")}
  for(const {state:t} of all){const k=JSON.stringify(t);if(!seen.has(k)){seen.add(k);q.push(t)}}
 }
 return {checked,drainEdges,maxRank};
}

function verifyDrain(){const total={configs:0,checked:0,drainEdges:0,maxRank:0};for(const bytes of [1,2,3])for(const slots of [1,2])for(const flight of [1,2])for(const credits of [1,2]){const r=checkDrainReachability({bytes,slots,flight,credits,grants:2,items:[1,2]});total.configs++;total.checked+=r.checked;total.drainEdges+=r.drainEdges;total.maxRank=Math.max(total.maxRank,r.maxRank)}return total}

test('shared backing: every reachable state admits finite cancellation/ACK drain',()=>assert.deepEqual(verifyDrain(),{"configs":24,"checked":8936,"drainEdges":12972,"maxRank":6}));
test('drain negative control detects missing acknowledgement progress',()=>assert.throws(()=>checkDrainReachability({bytes:3,slots:2,flight:2,credits:2,grants:2,items:[1,2]},'lost_ack'),/no drain transition/));
