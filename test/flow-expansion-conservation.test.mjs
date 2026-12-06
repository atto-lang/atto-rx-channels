// Finite abstract lazy sequential flat_map with known bounded expansion; not compiler or guest proof.
import test from 'node:test';
import assert from 'node:assert/strict';

function start(){return {phase:"open",next:0,parent:null,cursor:0,granted:0,free:0,revoked:0,queued:[],flight:[],delivered:[],discarded:[],generated:[],retired:[]}}

function key(x){return x.join(":")}

function parentBytes(i){return 1+(i%2)}

function childBytes(x){return 1+(x[1]%2)}

function retained(s){return (s.parent===null?0:parentBytes(s.parent))+[...s.queued,...s.flight].reduce((a,x)=>a+childBytes(x),0)}

function required(i,c){return parentBytes(i)+Math.min(c.expansions[i],2)}

function abort(t,kind){t.phase=kind;t.revoked+=t.free+t.queued.length;t.free=0;t.discarded.push(...t.queued);t.queued=[];if(t.parent!==null){t.retired.push(t.parent);t.parent=null;t.cursor=0}}

function successors(s,c,mutant=""){
 const out=[];
 function step(name,fn){const t=JSON.parse(JSON.stringify(s));fn(t);out.push([name,t])}
 if(s.phase==="open"){
   if(s.granted<c.grants&&s.free+s.queued.length<c.demand)step("grant",t=>{t.granted++;t.free++});
   if(s.parent===null&&s.next<c.expansions.length&&s.free>0){
     if(required(s.next,c)>c.bytes)step("oversize",t=>abort(t,"error"));
     else if(retained(s)+parentBytes(s.next)<=c.bytes)step("pull",t=>{t.parent=t.next++;t.cursor=0});
   }
   if(s.parent!==null&&s.cursor===c.expansions[s.parent])
     step("retire",t=>{t.retired.push(t.parent);t.parent=null;t.cursor=0});
   if(s.parent!==null&&s.cursor<c.expansions[s.parent]&&(s.free>0||mutant==="free_child")&&s.queued.length<c.slots){
     const x=[s.parent,s.cursor];
     if(retained(s)+childBytes(x)<=c.bytes||mutant==="omit_parent_charge"&&retained(s)-parentBytes(s.parent)+childBytes(x)<=c.bytes)
       step("expand",t=>{t.cursor++;if(t.free>0)t.free--;t.generated.push(x);t.queued.push(x)});
   }
   if(s.queued.length&&s.flight.length<c.flight)step("deliver",t=>{const x=t.queued.shift();t.flight.push(x);t.delivered.push(x)});
   if(s.next===c.expansions.length&&s.parent===null&&!s.queued.length)
     step("complete",t=>{t.phase="complete";t.revoked+=t.free;t.free=0});
   for(const kind of ["cancel","error"])step(kind,t=>abort(t,kind));
 }
 if(s.flight.length)step("ack",t=>{t.flight.shift()});
 return out;
}

function invariant(s,c){
 const require=(ok,msg)=>{if(!ok)throw Error(msg)};
 require(s.free>=0&&s.granted<=c.grants&&s.free+s.queued.length<=c.demand,"credit bound");
 require(s.granted===s.free+s.queued.length+s.delivered.length+s.revoked,"credit conservation");
 require(retained(s)<=c.bytes,"retained byte bound");
 require(s.queued.length<=c.slots&&s.flight.length<=c.flight,"slot bound");
 const parents=[...s.retired,...(s.parent===null?[]:[s.parent])];
 require(parents.length===s.next&&new Set(parents).size===s.next&&parents.every(i=>i>=0&&i<s.next),"parent ownership conservation");
 const generated=s.generated.map(key),accounted=[...s.queued,...s.delivered,...s.discarded].map(key);
 require(accounted.length===generated.length&&new Set(accounted).size===generated.length&&accounted.every(x=>generated.includes(x)),"child ownership conservation");
 require(s.generated.every(([p,j],i)=>p<s.next&&j>=0&&j<c.expansions[p]&&(i===0||p>s.generated[i-1][0]||p===s.generated[i-1][0]&&j===s.generated[i-1][1]+1)),"child sequence");
 if(s.parent!==null)require(s.generated.filter(x=>x[0]===s.parent).length===s.cursor&&required(s.parent,c)<=c.bytes,"parent cursor or intrinsic budget");
 require(s.delivered.every((x,i)=>i===0||generated.indexOf(key(s.delivered[i-1]))<generated.indexOf(key(x))),"FIFO");
 require(s.flight.every(x=>s.delivered.some(y=>key(x)===key(y)))&&new Set(s.flight.map(key)).size===s.flight.length,"ACK accounting");
 if(s.phase!=="open")require(!s.free&&!s.queued.length&&s.parent===null,"terminal cleanup");
 if(s.phase==="complete")require(s.generated.length===c.expansions.reduce((a,b)=>a+b,0),"complete before expansion finished");
}

function explore(c,mutant=""){
 const first=start(),queue=[first],seen=new Set([JSON.stringify(first)]);let edges=0,oversize=0;
 for(let i=0;i<queue.length;i++){
  const s=queue[i];invariant(s,c);
  for(const [op,t] of successors(s,c,mutant)){
   edges++;try{invariant(t,c)}catch(e){throw Error(op+": "+e.message)}
   if(op==="pull"&&s.free===0)throw Error("prefetch without demand");
   if(op==="oversize"){oversize++;if(t.next!==s.next)throw Error("oversize consumed input")}
   if(["cancel","error","oversize"].includes(op)&&JSON.stringify(t.flight)!==JSON.stringify(s.flight))throw Error("early retirement");
   if(s.phase!=="open"&&t.phase!==s.phase)throw Error("terminal resurrection");
   const k=JSON.stringify(t);if(!seen.has(k)){seen.add(k);queue.push(t)}
  }
 }
 return {states:seen.size,edges,oversize};
}

function verify(){
 let states=0,edges=0,configs=0,oversize=0;
 for(const expansions of [[0,2],[2,0],[1,2],[2,2]])for(const bytes of [2,3,4])for(const slots of [1,2])for(const flight of [1,2]){
  const r=explore({expansions,bytes,slots,flight,grants:4,demand:2});states+=r.states;edges+=r.edges;oversize+=r.oversize;configs++;
 }
 return {states,edges,configs,oversize};
}

test('bounded flat_map: demand, parent and child ownership, byte and terminal invariants',()=>assert.deepEqual(verify(),{"states":3016,"edges":5222,"configs":48,"oversize":92}));

test('negative controls detect uncredited child and omitted parent byte charge',()=>{
const c={"expansions":[2,2],"bytes":4,"slots":2,"flight":1,"grants":4,"demand":2};
assert.throws(()=>explore(c,'free_child'),/credit conservation/);
assert.throws(()=>explore(c,'omit_parent_charge'),/retained byte bound/);
});
