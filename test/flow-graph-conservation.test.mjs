// Finite abstract two-edge protocol; not implementation, guest, or concurrent linearizability proof.
import test from 'node:test';
import assert from 'node:assert/strict';

function initial(){return {next:0,free:0,grants:0,revoked:0,a:[],b:[],flight:[],delivered:[],discarded:[],phase:"open"}}

function bytes(ids,c){return ids.reduce((n,i)=>n+c.sizes[i],0)}

function successors(s,c,mutant=""){
 const out=[];
 function step(name,f){const t=JSON.parse(JSON.stringify(s));f(t);out.push([name,t])}
 const retained=[...s.a,...s.b,...s.flight];
 const outstanding=s.free+s.a.length+s.b.length;
 if(s.phase==="open" && s.grants<c.grantLimit && outstanding<c.maxDemand)step("grant",t=>{t.grants++;t.free++});
 if(s.phase==="open" && s.next<c.sizes.length && s.free>0 && s.a.length<c.aCap && (mutant==="ignore_bytes"||bytes(retained,c)+c.sizes[s.next]<=c.byteCap))step("admit",t=>{t.a.push(t.next++);t.free--});
 if(s.phase==="open" && s.next===c.sizes.length)step("close",t=>{t.phase="drain"});
 if(s.phase==="open")step("early_close",t=>{t.phase="drain"});
 if(s.phase==="open"||s.phase==="drain"){
   if(s.a.length && c.filtered.includes(s.a[0]))step("filter",t=>{t.discarded.push(t.a.shift());if(mutant!=="lose_refund")t.free++});
   if(s.a.length && !c.filtered.includes(s.a[0]) && s.b.length<c.bCap)step("move",t=>t.b.push(t.a.shift()));
   if(s.b.length && s.flight.length<c.flightCap)step("deliver",t=>{const id=t.b.shift();t.flight.push(id);t.delivered.push(id)});
   if(s.phase==="drain"&&!s.a.length&&!s.b.length)step("complete",t=>{t.revoked+=t.free;t.free=0;t.phase="complete"});
   for(const kind of ["cancel","error"])step(kind,t=>{t.revoked+=t.free+t.a.length+t.b.length;t.free=0;t.discarded.push(...t.a,...t.b);t.a=[];t.b=[];t.phase=kind});
 }
 if(s.flight.length)step("ack",t=>{t.flight.shift()});
 return out;
}

function invariant(s,c){
 const need=(ok,msg)=>{if(!ok)throw Error(msg)};
 const retained=[...s.a,...s.b,...s.flight];
 const ownership=[...s.a,...s.b,...s.delivered,...s.discarded];
 need(s.free>=0&&s.grants<=c.grantLimit,"demand range");
 need(s.free+s.a.length+s.b.length<=c.maxDemand,"outstanding credit bound");
 need(s.grants===s.free+s.a.length+s.b.length+s.delivered.length+s.revoked,"credit conservation");
 need(s.a.length<=c.aCap&&s.b.length<=c.bCap&&s.flight.length<=c.flightCap,"slot bound");
 need(bytes(retained,c)<=c.byteCap,"byte bound");
 need(new Set(ownership).size===s.next&&ownership.length===s.next&&ownership.every(i=>Number.isInteger(i)&&i>=0&&i<s.next),"ownership conservation");
 need(s.flight.every(i=>s.delivered.includes(i))&&new Set(s.flight).size===s.flight.length,"ack accounting");
 need(s.delivered.every((i,j)=>!c.filtered.includes(i)&&(j===0||s.delivered[j-1]<i)),"FIFO or filter");
 if(["cancel","error","complete"].includes(s.phase))need(!s.a.length&&!s.b.length&&!s.free,"terminal cleanup");
}

function explore(c,mutant=""){
 const start=initial(),seen=new Set([JSON.stringify(start)]),queue=[start];let edges=0;
 for(let i=0;i<queue.length;i++){
   const s=queue[i];invariant(s,c);
   const next=successors(s,c,mutant);
   if(!next.length&&!["complete","cancel","error"].includes(s.phase))throw Error("nonterminal deadlock");
   for(const [op,t] of next){
     edges++;
     try{invariant(t,c)}catch(e){throw Error(op+": "+e.message)}
     if(["complete","cancel","error"].includes(s.phase)&&t.phase!==s.phase)throw Error("terminal resurrection");
     const key=JSON.stringify(t);if(!seen.has(key)){seen.add(key);queue.push(t)}
   }
 }
 return {states:seen.size,edges};
}

function configurations(){return [1,2].flatMap(aCap=>[1,2].flatMap(bCap=>[1,2].flatMap(flightCap=>[2,3].flatMap(byteCap=>[[],[0,2]].map(filtered=>({aCap,bCap,flightCap,byteCap,filtered,sizes:[1,2,1],grantLimit:4,maxDemand:2}))))))}

function verify(){
 let states=0,edges=0;
 for(const c of configurations()){const n=explore(c);states+=n.states;edges+=n.edges}
 return {states,edges,configs:configurations().length};
}

test('exhaustive reachable states: two-edge credit, byte, ownership and terminal conservation',()=>assert.deepEqual(verify(),{"states":4052,"edges":8884,"configs":32}));

test('negative controls reject omitted filter refund and missing byte admission guard',()=>{
const c={"aCap":2,"bCap":2,"flightCap":2,"byteCap":2,"filtered":[0],"sizes":[1,2,1],"grantLimit":4,"maxDemand":2};
assert.throws(()=>explore(c,'lose_refund'),/credit conservation/);
assert.throws(()=>explore(c,'ignore_bytes'),/byte bound/);
});
