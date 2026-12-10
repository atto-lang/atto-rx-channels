// Independent finite reference interpretations, not production compiler fusion or guest proof.
import test from 'node:test';
import assert from 'node:assert/strict';

function source(input, trace) {
  let i=0;
  return () => {
    if(i===input.length){trace.push(['end']);return {kind:'complete'};}
    const value=input[i++];trace.push(['pull',value]);return {kind:'next',value};
  };
}

function callback(op,v,trace,i) {
  trace.push(['callback',i,op,v]);
  if(op==='map_checked' && v===-1) return {kind:'error',error:'negative'};
  if(op==='filter_even' && v%2!==0) return {kind:'skip'};
  if(op==='filter_map' && v===0) return {kind:'skip'};
  return {kind:'next',value:op==='map_inc'?v+1:op==='filter_map'?v*2:v};
}

function reference(input, ops, trace) {
  let pull=source(input,trace);
  for(const [i,op] of ops.entries()){
    const upstream=pull;
    let remaining=op==='take_zero'?0:1;
    pull=()=>{
      if(op.startsWith('take_') && remaining===0)return {kind:'complete'};
      for(;;){
        const e=upstream();
        if(e.kind!=='next')return e;
        if(op==='skip_one'){if(remaining){remaining--;continue;}return e;}
        if(op.startsWith('take_')){remaining--;return e;}
        const out=callback(op,e.value,trace,i);
        if(out.kind!=='skip')return out;
      }
    };
  }
  return pull;
}

function fused(input, ops, trace) {
  const pull=source(input,trace);
  const rem=ops.map(op=>op==='take_zero'?0:1);
  return ()=>{
    outer: for(;;){
      for(let i=0;i<ops.length;i++) if(ops[i].startsWith('take_') && rem[i]===0)return {kind:'complete'};
      let e=pull();
      if(e.kind!=='next')return e;
      for(let i=0;i<ops.length;i++){
        const op=ops[i];
        if(op==='skip_one'){if(rem[i]){rem[i]--;continue outer;}continue;}
        if(op.startsWith('take_')){rem[i]--;continue;}
        e=callback(op,e.value,trace,i);
        if(e.kind==='skip')continue outer;
        if(e.kind!=='next')return e;
      }
      return e;
    }
  };
}

function execute(factory,input,ops,limit){
  const trace=[], events=[];
  const pull=factory(input,ops,trace);
  for(let delivered=0;delivered<limit;delivered++){
    const event=pull();events.push(event);
    if(event.kind!=='next')return {trace,events};
  }
  events.push({kind:'cancelled'});
  return {trace,events};
}

function words(alphabet,max){
  const all=[[]];let level=[[]];
  for(let i=0;i<max;i++){level=level.flatMap(w=>alphabet.map(x=>[...w,x]));all.push(...level);}
  return all;
}

function verify(){
  const inputs=words([-1,0,1,2],3);
  const graphs=words(['map_inc','filter_even','filter_map','skip_one','take_zero','take_one','map_checked'],3);
  let count=0;
  for(const input of inputs)for(const ops of graphs)for(const limit of [0,1,2,4]){
    const a=execute(reference,input,ops,limit), b=execute(fused,input,ops,limit);
    if(JSON.stringify(a)!==JSON.stringify(b))throw new Error(JSON.stringify({input,ops,limit,a,b}));
    if(a.events.filter(e=>e.kind==='next').length>limit)throw new Error('excess downstream output');
    if(limit===0 && a.trace.length)throw new Error('prefetch before demand');
    count++;
  }
  if(count!==136000)throw new Error('unexpected coverage '+count);
  return count;
}

test('bounded lazy pull/fusion equivalence including callback trace, failure and cancellation',()=>assert.equal(verify(),136000));
