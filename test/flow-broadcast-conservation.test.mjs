// Finite abstract strict broadcast with per-subscriber credits; not guest execution.
import test from 'node:test';
import assert from 'node:assert/strict';

function start(){return {next:0,closed:false,subs:[0,1].map(()=>({phase:"open",granted:0,free:0,revoked:0,admitted:[],queued:[],flight:[],delivered:[],dropped:[]}))}}

function charged(s,c){return s.subs.reduce((n,b)=>n+[...b.queued,...b.flight].reduce((m,id)=>m+c.sizes[id],0),0)}

function moves(s,c,mutant=""){
 const out=[];
 function emit(name,fn){const t=JSON.parse(JSON.stringify(s));fn(t);out.push([name,t])}
 const active=s.subs.map((b,i)=>b.phase==="open"?i:-1).filter(i=>i>=0);
 if(!s.closed && s.next<c.sizes.length && active.length){
   const eligible=active.filter(i=>s.subs[i].free>0&&s.subs[i].queued.length<c.slots[i]);
   const targets=mutant==="partial"?eligible:active;
   if(targets.length && (mutant==="partial"||eligible.length===active.length) &&
      (mutant==="undercharge"?charged(s,c)+c.sizes[s.next]:charged(s,c)+targets.length*c.sizes[s.next])<=c.bytes)
     emit("publish",t=>{const id=t.next++;for(const i of targets){const b=t.subs[i];b.free--;b.queued.push(id);b.admitted.push(id)}});
 }
 if(!s.closed)emit("close",t=>{t.closed=true});
 for(let i=0;i<2;i++){
   const b=s.subs[i];
   if(!s.closed&&b.phase==="open"&&b.granted<2&&b.free+b.queued.length<2)
     emit("grant"+i,t=>{t.subs[i].granted++;t.subs[i].free++});
   if(b.phase==="open"&&b.queued.length&&b.flight.length<c.inFlight)
     emit("deliver"+i,t=>{const x=t.subs[i],id=x.queued.shift();x.flight.push(id);x.delivered.push(id)});
   if(b.flight.length)emit("ack"+i,t=>{t.subs[i].flight.shift()});
   if(b.phase==="open")emit("cancel"+i,t=>{const x=t.subs[i];x.phase="cancelled";x.revoked+=x.free+x.queued.length;x.free=0;x.dropped.push(...x.queued);x.queued=[]});
   if(s.closed&&b.phase==="open"&&!b.queued.length)
     emit("complete"+i,t=>{const x=t.subs[i];x.phase="complete";x.revoked+=x.free;x.free=0});
 }
 return out;
}

function check(s,c){
 const require=(x,msg)=>{if(!x)throw Error(msg)};
 require(charged(s,c)<=c.bytes,"retained bytes exceed budget");
 for(const [i,b] of s.subs.entries()){
   require(b.free>=0&&b.granted<=2&&b.free+b.queued.length<=2,"credit bounds");
   require(b.granted===b.free+b.queued.length+b.delivered.length+b.revoked,"credit conservation");
   require(b.queued.length<=c.slots[i]&&b.flight.length<=c.inFlight,"slot bounds");
   const accounted=[...b.queued,...b.delivered,...b.dropped];
   require(accounted.length===b.admitted.length&&new Set(accounted).size===accounted.length&&accounted.every(id=>b.admitted.includes(id)),"branch ownership");
   require(b.admitted.every((id,j)=>id<s.next&&(j===0||b.admitted[j-1]<id)),"admission order");
   require(b.delivered.every((id,j)=>j===0||b.delivered[j-1]<id),"delivery order");
   require(b.flight.every(id=>b.delivered.includes(id))&&new Set(b.flight).size===b.flight.length,"ack accounting");
   if(b.phase!=="open")require(!b.free&&!b.queued.length,"terminal cleanup");
 }
}

function explore(c,mutant=""){
 const first=start(),q=[first],seen=new Set([JSON.stringify(first)]);let edges=0;
 for(let k=0;k<q.length;k++){
   const s=q[k];check(s,c);
   for(const [name,t] of moves(s,c,mutant)){
     edges++;check(t,c);
     if(name==="publish"){
       for(let i=0;i<2;i++){
         if(s.subs[i].phase==="open"&&t.subs[i].admitted.length!==s.subs[i].admitted.length+1)throw Error("partial broadcast");
         if(s.subs[i].phase!=="open"&&t.subs[i].admitted.length!==s.subs[i].admitted.length)throw Error("post-terminal publish");
       }
     }
     for(let i=0;i<2;i++){
       if(s.subs[i].phase!=="open"&&s.subs[i].phase!==t.subs[i].phase)throw Error("terminal resurrection");
       if(name==="cancel"+i&&JSON.stringify(s.subs[i].flight)!==JSON.stringify(t.subs[i].flight))throw Error("early retirement");
     }
     const key=JSON.stringify(t);if(!seen.has(key)){seen.add(key);q.push(t)}
   }
 }
 return {states:seen.size,edges};
}

function verify(){let states=0,edges=0,configs=0;for(const a of [1,2])for(const b of [1,2])for(const bytes of [2,4])for(const inFlight of [1,2]){const n=explore({slots:[a,b],bytes,inFlight,sizes:[1,2]});states+=n.states;edges+=n.edges;configs++}return {states,edges,configs}}

test('bounded strict fanout: all reachable states preserve branch demand and retained bytes',()=>assert.deepEqual(verify(),{"states":16568,"edges":36160,"configs":16}));

test('negative controls detect partial publication and undercounted fanout copies',()=>{
const c={"slots":[1,1],"bytes":2,"inFlight":1,"sizes":[1,2]};
assert.throws(()=>explore(c,'partial'),/partial broadcast/);
assert.throws(()=>explore(c,'undercharge'),/retained bytes exceed budget/);
});
