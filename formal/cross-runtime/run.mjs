import fs from 'node:fs';
import assert from 'node:assert/strict';
const rows=JSON.parse(fs.readFileSync('vectors.json','utf8'));
// Reference JS implementation; fields decoded individually rather than bit-mask transitions.
function transition(cap,b,a){
 let flags=Array.from({length:7},(_,i)=>Boolean(b&(1<<i)));
 let [s,r,c,p,m,f,x]=flags,w=(b>>7)&3,t=(b>>9)&3,e=0;
 switch(a){
 case 0: if(!s){s=true;e=1;} break;
 case 1: if(s&&!r&&!x&&!t){r=c=true;e=1;} break;
 case 2: case 3: case 4: if(c&&!x&&!f&&!w){c=false;w=a-1;f=a!==2;e=1;} break;
 case 5: if(r&&!p){p=true;e=1;} break;
 case 6: if(w&&!m&&!x&&(cap!==0||p)){m=true;e=2;} break;
 case 7: if(p&&(x||m)){e=x?6:w+2;t=x?3:w-1;r=c=p=m=false;w=0;} break;
 case 8: if(!x&&!t){x=true;c=false;if(!m)w=0;e=1;} break;
 }
 return (([s,r,c,p,m,f,x].reduce((n,z,i)=>n+(z?1<<i:0),0)|(w<<7)|(t<<9))<<3)|e;
}
const wasm=await WebAssembly.instantiate(fs.readFileSync('protocol.wasm'));
for(const [cap,b,a,n,e] of rows){const want=(n<<3)|e;assert.equal(transition(cap,b,a),want);assert.equal(wasm.instance.exports.protocol(cap,b,a),want);}
console.log(`JavaScript: ${rows.length} edges passed; compiled WebAssembly: ${rows.length} edges passed`);
