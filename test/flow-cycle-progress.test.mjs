// Exhaustive finite occupancy abstraction for a single directed ring; not a guest or scheduler proof.
import test from 'node:test';
import assert from 'node:assert/strict';

function vectors(caps){
 let result=[[]];for(const cap of caps)result=result.flatMap(prefix=>Array.from({length:cap+1},(_,i)=>[...prefix,i]));return result;
}

function sum(xs){return xs.reduce((a,b)=>a+b,0)}

function next(q,caps,drain,mutant=""){
 const out=[];
 for(let i=0;i<q.length;i++){
   const j=(i+1)%q.length;
   if(q[i]>0&&(q[j]<caps[j]||mutant==="ignore_capacity")){
     const t=q.slice();t[i]--;t[j]++;out.push({kind:"move",state:t});
   }
 }
 if(drain&&q[0]>0){const t=q.slice();t[0]--;out.push({kind:"drain",state:t});}
 return out;
}

function model(caps,drain=false,mutant=""){
 const states=vectors(caps),key=q=>q.join(","),reverse=new Map(states.map(q=>[key(q),[]]));
 let edges=0,empty=0,full=0,deadlocks=0;
 for(const q of states){
   const count=sum(q),moves=next(q,caps,drain,mutant);
   if(count===0)empty++;
   if(count===sum(caps))full++;
   if(count>0&&!moves.length)deadlocks++;
   if(count>0&&count<sum(caps)&&!moves.length)throw Error("mixed ring deadlocked");
   if(drain&&count>0&&!moves.length)throw Error("drain deadlocked");
   for(const e of moves){
     const t=e.state;edges++;
     if(t.some((v,i)=>v<0||v>caps[i]))throw Error("capacity violation");
     if(sum(t)!==count-(e.kind==="drain"?1:0))throw Error("token conservation");
     reverse.get(key(t)).push(key(q));
   }
 }
 // Reverse reachability from empty: existential termination, not fairness.
 const zero=key(caps.map(()=>0)),seen=new Set([zero]),queue=[zero];
 for(let i=0;i<queue.length;i++)for(const p of reverse.get(queue[i]))if(!seen.has(p)){seen.add(p);queue.push(p)}
 if(drain&&seen.size!==states.length)throw Error("some occupancy cannot drain");
 if(!drain&&(seen.size!==1||deadlocks!==1))throw Error("closed ring classification");
 return {states:states.length,edges,deadlocks,empty,full,canDrain:seen.size};
}

function verify(){
 const counts={configs:0,closedStates:0,closedEdges:0,drainStates:0,drainEdges:0,fullDeadlocks:0};
 for(const n of [2,3,4,5])for(const caps of vectors(Array(n).fill(1)).map(v=>v.map(x=>x+1))){
   const a=model(caps),b=model(caps,true);
   counts.configs++;counts.closedStates+=a.states;counts.closedEdges+=a.edges;counts.drainStates+=b.states;counts.drainEdges+=b.edges;counts.fullDeadlocks+=a.deadlocks;
 }
 return counts;
}

test('bounded rings: classify full-ring deadlock and prove existential drain reachability',()=>assert.deepEqual(verify(),{"configs":60,"closedStates":3900,"closedEdges":6678,"drainStates":3900,"drainEdges":9018,"fullDeadlocks":60}));

test('negative control: removing the downstream capacity guard violates bounds',()=>assert.throws(()=>model([1,1],false,'ignore_capacity'),/capacity violation/));

test('minimal examples: empty feedback needs seed, saturated feedback needs a free slot or drain',()=>{
assert.deepEqual(next([0,0],[1,1],false),[]);
assert.deepEqual(next([1,1],[1,1],false),[]);
assert.deepEqual(next([1,0],[1,1],false),[{kind:'move',state:[0,1]}]);
assert.deepEqual(next([1,1],[1,1],true),[{kind:'drain',state:[0,1]}]);
});
