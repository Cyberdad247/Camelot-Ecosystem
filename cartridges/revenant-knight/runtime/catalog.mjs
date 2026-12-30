// SPDX-License-Identifier: MIT
// Operator-supplied catalog snapshots only; never fetch/install linked content.
import {boundedRead,digest,atomicWrite} from './common.mjs';
import {fileURLToPath} from 'node:url';
export function indexCatalog(source,b){
  if(!['awesome-rea','awesome-ghidra'].includes(source))throw Error('unsupported source');
  const text=b.toString('utf8'),links=new Set();
  const add=raw=>{try{const u=new URL(raw);if(u.protocol==='https:'&&!u.username&&!u.password&&u.hostname==='github.com'&&/^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/|$)/.test(u.pathname)){
    const [_,owner,repo]=u.pathname.split('/');links.add('https://github.com/'+owner+'/'+repo.replace(/\.git$/,''));
  }}catch{/* malformed link ignored */}};
  if(source==='awesome-ghidra'){for(const m of text.matchAll(/\]\((https:\/\/github\.com\/[^\s)]+)\)/g))add(m[1]);}
  else {
    const walk=(v,depth=0)=>{if(depth>25)return;if(typeof v==='string')add(v);else if(v&&typeof v==='object')for(const x of Object.values(v))walk(x,depth+1)};
    walk(JSON.parse(text));
  }
  return {schema:'camelot.revenant.catalog.v1',source,source_sha256:digest(b),entries:[...links].sort().map(url=>({url,status:'review_required',license:'unverified',install_allowed:false}))};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  const [source,input,output]=process.argv.slice(2);
  if(!source||!input||!output)throw Error('usage: catalog.mjs awesome-rea|awesome-ghidra INPUT OUTPUT');
  await atomicWrite(output,JSON.stringify(indexCatalog(source,await boundedRead(input,16*1024*1024)),null,2));
}
