// SPDX-License-Identifier: MIT
// Narrow stdio adapter for a single operator-approved job; no credential or command tools.
import readline from 'node:readline';
import { boundedRead,decode,validateLease,config } from './common.mjs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
export const TOOLS=[{name:'revenant_receipt',description:'Read the receipt for the one approved job. Collected is not confirmed.',inputSchema:{type:'object',properties:{},additionalProperties:false}}];
export function createDispatcher({claims,readReceipt}) {
  let initialized=false;
  return async request=>{
    if(request?.jsonrpc!=='2.0'||Array.isArray(request))return {jsonrpc:'2.0',id:request?.id??null,error:{code:-32600,message:'Invalid request'}};
    if(!Object.hasOwn(request,'id'))return null;
    const reply=result=>({jsonrpc:'2.0',id:request.id,result});
    const error=(code,message)=>({jsonrpc:'2.0',id:request.id,error:{code,message}});
    if(request.method==='initialize'){
      const requested=request.params?.protocolVersion;
      if(!['2024-11-05','2025-03-26','2025-06-18','2025-11-25'].includes(requested))return error(-32602,'Unsupported protocol version');
      initialized=true;return reply({protocolVersion:requested,capabilities:{tools:{}},serverInfo:{name:'revenant-receipts',version:'0.1.0'}});
    }
    if(!initialized)return error(-32002,'Initialize first');
    if(request.method==='ping')return reply({});
    if(request.method==='tools/list')return reply({tools:TOOLS});
    if(request.method==='tools/call' && request.params?.name==='revenant_receipt' && Object.keys(request.params.arguments??{}).length===0){
      try {
        if(claims.expires<=Math.floor(Date.now()/1000))throw Error('expired');
        const receipt=await readReceipt();
        return reply({content:[{type:'text',text:JSON.stringify(receipt)}]});
      } catch {return reply({isError:true,content:[{type:'text',text:'Receipt unavailable or authorization expired.'}]});}
    }
    return error(-32601,'Method or tool not permitted');
  };
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  const cfg=await config(),leaseFile=process.env.REVENANT_MCP_LEASE_FILE,signatureFile=process.env.REVENANT_MCP_SIGNATURE_FILE;
  if(!path.isAbsolute(leaseFile??'')||!path.isAbsolute(signatureFile??''))throw Error('operator lease files required');
  const payload=await boundedRead(leaseFile,1024),sig=await boundedRead(signatureFile,64);
  const claims=validateLease(payload,sig,cfg.key,cfg.tenant);
  const dispatch=createDispatcher({claims,readReceipt:async()=>{
    const receipt=JSON.parse((await boundedRead(path.join(cfg.root,claims.job,'receipt.json'),65536)).toString());
    if(receipt.tenant!==claims.tenant||receipt.job!==claims.job||receipt.scope!==claims.scope||receipt.target_sha256!==claims.sha256)throw Error('scope_mismatch');
    return receipt;
  }});
  for await(const line of readline.createInterface({input:process.stdin,crlfDelay:Infinity})){
    if(line.length>65536){process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32600,message:'Request too large'}})+'\n');continue;}
    try{const r=await dispatch(JSON.parse(line));if(r)process.stdout.write(JSON.stringify(r)+'\n');}
    catch{process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error'}})+'\n');}
  }
}
