// Bounded asynchronous reservation protocol: abstract interleavings, not guest execution.
import test from 'node:test';
import assert from 'node:assert/strict';

function start(){return {generation:0,open:true,next:0,grant:0,free:0,revoked:0,spent:0,records:[]}}

function charge(s){return s.records.filter(x=>["reserved","committed","observed","cancel_pending"].includes(x.state)).reduce((n,x)=>n+x.bytes,0)}

function successors(s,c,mutant=""){
 const out=[];
 function step(name,fn){const t=JSON.parse(JSON.stringify(s));fn(t);out.push({name,state:t})}
 if(s.open&&s.grant<c.grants&&s.free+s.records.filter(r=>r.g===s.generation&&r.state==="reserved").length<c.demand)
  step("grant",t=>{t.grant++;t.free++});
 if(s.open&&s.free>0&&s.next<c.tickets&&s.records.filter(x=>x.g===s.generation&&x.state==="reserved").length<c.reservations){
  for(const bytes of [1,2])if(charge(s)+bytes<=c.bytes)step("reserve",t=>{t.free--;t.records.push({id:t.next++,g:t.generation,bytes,state:"reserved",publications:0,retirements:0})});
 }
 for(const r of s.records){
  const i=r.id;
  if(r.state==="reserved"&&s.open&&r.g===s.generation)
   step("commit:"+i,t=>{t.records[i].state="committed";t.records[i].publications++;t.spent++});
  if(r.state==="reserved"&&s.open&&r.g===s.generation)
   step("rollback:"+i,t=>{t.records[i].state="retired";t.records[i].retirements++;t.free++});
  if(r.state==="committed"&&r.g===s.generation)
   step("observe:"+i,t=>{t.records[i].state="observed"});
  if(r.state==="observed")
   step("ack:"+i,t=>{t.records[i].state="retired";t.records[i].retirements++});
  if(r.state==="cancel_pending")
   step("late_finish:"+i,t=>{
    if(mutant==="late_publish"){t.records[i].state="committed";t.records[i].publications++;t.spent++}
    else {t.records[i].state="retired";t.records[i].retirements++}
   });
 }
 if(s.open)step("cancel",t=>{
  t.open=false;t.revoked+=t.free;t.free=0;
  for(const r of t.records)if(r.g===t.generation&&r.state==="reserved"){
    t.revoked++;
    if(mutant==="early_release"){r.state="retired";r.retirements++}
    else r.state="cancel_pending";
  }
 });
 if(!s.open&&s.generation<c.generations-1&&s.records.every(r=>r.state==="retired"))
  step("restart",t=>{t.generation++;t.open=true;t.grant=0;t.free=0;t.revoked=0;t.spent=0});
 return out;
}

function invariant(s,c){
 const require=(ok,msg)=>{if(!ok)throw Error(msg)};
 const current=s.records.filter(r=>r.g===s.generation);
 const reserved=current.filter(r=>r.state==="reserved").length;
 require(s.free>=0&&s.grant<=c.grants&&s.free+reserved<=c.demand,"demand bound");
 require(s.grant===s.free+reserved+s.spent+s.revoked,"credit conservation");
 require(charge(s)<=c.bytes&&reserved<=c.reservations,"resource bound");
 require(s.records.length===s.next&&s.next<=c.tickets,"ticket accounting");
 require(s.records.every((r,i)=>r.id===i&&r.g<=s.generation&&r.publications<=1&&r.retirements===(r.state==="retired"?1:0)),"once-only lifecycle");
 require(s.records.every(r=>r.g===s.generation||r.state==="retired"),"old generation resource");
 require(current.filter(r=>r.publications===1).length===s.spent,"publication accounting");
 require(s.open||(!s.free&&!reserved),"terminal fence");
}

function explore(c,mutant=""){
 const initial=start(),q=[initial],seen=new Set([JSON.stringify(initial)]);let edges=0,late=0,restarts=0;
 for(let i=0;i<q.length;i++){
  const s=q[i];invariant(s,c);
  for(const {name,state:t} of successors(s,c,mutant)){
   edges++;
   if(name==="cancel"){
    for(const r of s.records){
     const n=t.records[r.id];
     if(r.state==="reserved"&&(n.state!=="cancel_pending"||n.retirements!==r.retirements))throw Error("premature reservation release");
     if(["committed","observed"].includes(r.state)&&JSON.stringify(r)!==JSON.stringify(n))throw Error("cancel modified committed delivery");
    }
   }
   if(name.startsWith("late_finish:")){
    late++;
    const id=Number(name.split(":")[1]);
    if(t.records[id].publications!==s.records[id].publications)throw Error("late publication");
   }
   if(name==="restart")restarts++;
   invariant(t,c);
   const k=JSON.stringify(t);if(!seen.has(k)){seen.add(k);q.push(t)}
  }
 }
 return {states:seen.size,edges,late,restarts};
}

function verify(){
 const total={configs:0,states:0,edges:0,late:0,restarts:0};
 for(const bytes of [2,3,4])for(const reservations of [1,2])for(const demand of [1,2])for(const generations of [1,2]){
  const c={bytes,reservations,demand,generations,grants:2,tickets:3};
  const r=explore(c);total.configs++;for(const k of Object.keys(r))total[k]+=r[k];
 }
 return total;
}

test('async reservation: cancellation fence, late completion, physical retirement and generations',()=>assert.deepEqual(verify(),{"configs":24,"states":47688,"edges":79066,"late":4720,"restarts":1098}));

test('negative controls detect late publication and early reservation release',()=>{
const c={"bytes":4,"reservations":2,"demand":2,"generations":2,"grants":2,"tickets":3};
assert.throws(()=>explore(c,'late_publish'),/late publication/);
assert.throws(()=>explore(c,'early_release'),/premature reservation release/);
});
