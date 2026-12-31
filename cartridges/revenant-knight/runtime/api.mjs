// SPDX-License-Identifier: MIT
import {review} from './council.mjs';
import {assimilate} from './assimilation.mjs';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, writeFile, rename, rm, stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config,leaseFromHeaders,boundedRead,MAX_ARTIFACT,MAX_EVIDENCE,atomicWrite } from './common.mjs';

const WEB=path.join(path.dirname(fileURLToPath(import.meta.url)),'web');
const STATIC={'/':['index.html','text/html; charset=utf-8'],'/console.js':['console.js','text/javascript; charset=utf-8'],'/console.css':['console.css','text/css; charset=utf-8']};
const exists=async p=>{try{await stat(p);return true}catch(e){if(e.code==='ENOENT')return false;throw e}};
const json=(res,status,body)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(body));};
export function makeAPI(cfg) {
  let uploading=false;
  return http.createServer({requestTimeout:180_000,headersTimeout:10_000,maxHeaderSize:8192},async(req,res)=>{
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'");
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Cache-Control','no-store');
    try{
      if(req.method==='GET' && req.url==='/healthz')return json(res,200,{service:'revenant-ingress',status:'up',worker:'not_verified'});
      if(req.method==='GET' && STATIC[req.url]){
        const [name,type]=STATIC[req.url];res.writeHead(200,{'Content-Type':type});return res.end(await boundedRead(path.join(WEB,name),256*1024));
      }
      const match=/^\/v1\/jobs\/([a-f0-9]{32})(?:\/(evidence|video-md|review|assimilation))?$/.exec(req.url??'');
      const submit=req.method==='POST' && req.url==='/v1/jobs';
      if (!submit && !(req.method==='GET' && match)) return json(res,404,{error:'not_found'});
      let lease;
      try{lease=leaseFromHeaders(req.headers,cfg);}catch{return json(res,403,{error:'authorization_required'});}
      const c=lease.claims, dir=path.join(cfg.root,c.job);
      if(submit){
        if(uploading) return json(res,429,{error:'one_upload_at_a_time'});
        const len=Number(req.headers['content-length']);
        if(req.headers['content-type']!=='application/octet-stream' || !Number.isSafeInteger(len) || len<1 || len>MAX_ARTIFACT)
          return json(res,413,{error:'bounded_octet_stream_required'});
        uploading=true;let created=false;
        try{
          if((await readdir(cfg.root)).length>=128)return json(res,507,{error:'retention_capacity_reached'});
          try{await mkdir(dir,{mode:0o700});created=true;}catch(e){if(e.code==='EEXIST')return json(res,409,{error:'job_already_exists'});throw e;}
          const hash=createHash('sha256');let count=0;
          const meter=new Transform({transform(chunk,_enc,cb){count+=chunk.length;if(count>len || count>MAX_ARTIFACT)return cb(Error('oversize'));hash.update(chunk);cb(null,chunk)}});
          await pipeline(req,meter,createWriteStream(path.join(dir,'artifact.part'),{mode:0o600,flags:'wx'}));
          if(count!==len || hash.digest('hex')!==c.sha256)throw Error('artifact_digest_mismatch');
          await rename(path.join(dir,'artifact.part'),path.join(dir,'artifact'));
          await writeFile(path.join(dir,'lease.txt'),lease.payload,{mode:0o600,flag:'wx'});
          await writeFile(path.join(dir,'lease.sig'),lease.sig,{mode:0o600,flag:'wx'});
          await atomicWrite(path.join(dir,'READY'),'ready\n');
          created=false;return json(res,202,{job:c.job,state:'queued',scope:c.scope});
        }catch(e){if(created)await rm(dir,{recursive:true,force:true});if(!res.destroyed)return json(res,400,{error:'admission_failed'});}
        finally{uploading=false;}
        return;
      }
      if(match[1]!==c.job || !(await exists(path.join(dir,'READY'))))return json(res,404,{error:'not_found'});
      // A renewed lease may extend access, but cannot change the tenant, job, artifact or scope.
      const original=(await boundedRead(path.join(dir,'lease.txt'),1024)).toString('utf8').split('\n');
      if(original[1]!==c.tenant || original[2]!==c.job || original[3]!==c.scope || original[4]!==c.sha256)return json(res,403,{error:'scope_mismatch'});
      const receipt=path.join(dir,'receipt.json');
      if(!(await exists(receipt)))return json(res,200,{job:c.job,state:await exists(path.join(dir,'CLAIMED'))?'running_or_interrupted':'queued'});
      const data=JSON.parse((await boundedRead(receipt,65536)).toString());
      if(match[2]==='assimilation')return json(res,200,await assimilate(cfg,c,data,dir));
      if(match[2]==='review')return json(res,200,await review(c,data,dir));
      if(!match[2])return json(res,200,data);
      if(data.state!=='collected_pending_review')return json(res,409,{error:'no_validated_provider_output'});
      const item=match[2]==='evidence'?'evidence.json':'VIDEO.md';
      if(!data.artifacts?.some(a=>a.name===item))return json(res,404,{error:'artifact_unavailable'});
      const b=await boundedRead(path.join(dir,item),MAX_EVIDENCE);
      const expected=data.artifacts.find(a=>a.name===item).sha256;
      if(createHash('sha256').update(b).digest('hex')!==expected)return json(res,409,{error:'artifact_integrity_failure'});
      res.writeHead(200,{'Content-Type':item==='VIDEO.md'?'text/plain; charset=utf-8':'application/json','Content-Disposition':'attachment; filename="'+item+'"'});res.end(b);
    }catch{if(!res.headersSent&&!res.destroyed)json(res,500,{error:'internal_error'});else res.destroy();}
  });
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  const cfg=await config();
  cfg.decisions=process.env.REVENANT_DECISIONS;
  if(cfg.decisions && !path.isAbsolute(cfg.decisions))throw Error("Absolute decisions root required");
  const host=process.env.REVENANT_BIND??'127.0.0.1',port=Number(process.env.REVENANT_PORT??8085);
  makeAPI(cfg).listen(port,host,()=>console.log('revenant ingress ready'));
}
