// SPDX-License-Identifier: MIT
import { spawn } from 'node:child_process';
import { mkdir,readdir,stat,writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config,validateLease,boundedRead,atomicWrite,digest,MAX_EVIDENCE,jobPattern } from './common.mjs';
const exists=async p=>{try{await stat(p);return true}catch(e){if(e.code==='ENOENT')return false;throw e}};
const parse=b=>JSON.parse(b.toString('utf8'));
export function validateProvider(scope,b) {
  const d=parse(b);
  if(!d || typeof d!=='object' || Array.isArray(d))throw Error('provider_invalid_shape');
  if(scope==='native'||scope==='js-archive'){
    if(typeof d.evidence_id!=='string'||!d.evidence_id.length||!Object.hasOwn(d,'normalized_result')||d.normalized_result===null||d.error)
      throw Error('rea_evidence_missing');
  } else if(scope==='video-metadata'){
    if(!Array.isArray(d.streams)||!d.streams.some(s=>s.codec_type==='video')||!d.format)throw Error('ffprobe_no_video_stream');
  } else if(!Array.isArray(d.shots)||!d.shots.length)throw Error('video_breakdown_missing_shots');
  return d;
}
async function executeGuard(guard,dir,pub) {
  return new Promise((resolve,reject)=>{
    const child=spawn(guard,[dir,pub],{stdio:['ignore','ignore','ignore'],shell:false});
    child.on('error',reject);child.on('close',(code)=>code===0?resolve():reject(Error('guard_or_provider_failed')));
  });
}
export async function processJob(cfg,job,guard){
  if(!jobPattern.test(job))return false;
  const dir=path.join(cfg.root,job);
  if(!(await exists(path.join(dir,'READY')))||await exists(path.join(dir,'receipt.json')))return false;
  // Durable claim: never retry automatically after a crash; operator must issue a new job.
  try{await mkdir(path.join(dir,'CLAIMED'),{mode:0o700})}catch(e){if(e.code==='EEXIST')return false;throw e;}
  const started=new Date().toISOString();
  let claims;
  const artifacts=[];
  let receipt;
  try{
    claims=validateLease(await boundedRead(path.join(dir,'lease.txt'),1024),await boundedRead(path.join(dir,'lease.sig'),64),cfg.key,cfg.tenant);
    if(claims.job!==job)throw Error('job_mismatch');
    await executeGuard(guard,dir,cfg.pub);
    const source=claims.scope==='video-breakdown'?path.join(dir,'video','breakdown.json'):path.join(dir,'provider.stdout');
    const data=await boundedRead(source,MAX_EVIDENCE);
    const parsed=validateProvider(claims.scope,data);
    await atomicWrite(path.join(dir,'evidence.json'),data);
    artifacts.push({name:'evidence.json',sha256:digest(data),bytes:data.length});
    if(claims.scope==='video-breakdown'){
      const md=await boundedRead(path.join(dir,'video','VIDEO.md'),4*1024*1024);
      if(!md.length)throw Error('video_md_missing');
      await atomicWrite(path.join(dir,'VIDEO.md'),md);
      artifacts.push({name:'VIDEO.md',sha256:digest(md),bytes:md.length});
    }
    receipt={schema:'camelot.revenant.receipt.v1',tenant:cfg.tenant,job,scope:claims.scope,
      target_sha256:claims.sha256,authorization_verdict:claims.verdict,
      provider:({native:'rea-ghidra','js-archive':'rea','video-metadata':'ffprobe','video-breakdown':'rea-video'})[claims.scope],
      provider_build:cfg.providerBuild??'local-test-unpinned',
      evidence_id:typeof parsed.evidence_id==='string'?parsed.evidence_id:null,
      state:'collected_pending_review',confirmed:false,artifacts,
      limitations:['Provider output only; not independently validated.','No runtime execution or automatic publication.'],started,finished:new Date().toISOString()};
  }catch{
    receipt={schema:'camelot.revenant.receipt.v1',tenant:cfg.tenant,job,scope:claims?.scope??null,
      target_sha256:claims?.sha256??null,authorization_verdict:claims?.verdict??null,provider:null,
      evidence_id:null,state:'failed',confirmed:false,artifacts:[],limitations:['Authorization, provider, timeout, or output validation failed. Operator may inspect private logs.'],started,finished:new Date().toISOString()};
  }
  await atomicWrite(path.join(dir,'receipt.json'),JSON.stringify(receipt,null,2));
  return true;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  const cfg=await config(),guard=process.env.REVENANT_GUARD;
  cfg.providerBuild=process.env.REVENANT_PROVIDER_BUILD;
  if(!/^sha256:[a-f0-9]{64}$/.test(cfg.providerBuild??''))throw Error('Pinned provider build digest required');
  if(!path.isAbsolute(guard??''))throw Error('REVENANT_GUARD absolute path required');
  // One worker replica per tenant. Claim directories prevent simultaneous duplicate execution.
  for(;;){for(const dir of await readdir(cfg.root,{withFileTypes:true})){if(dir.isDirectory())await processJob(cfg,dir.name,guard);}
    await new Promise(r=>setTimeout(r,1000));}
}
