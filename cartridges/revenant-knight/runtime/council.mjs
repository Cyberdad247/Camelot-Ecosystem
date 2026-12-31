// SPDX-License-Identifier: MIT
import {createHash} from 'node:crypto';
import {open} from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {MAX_EVIDENCE} from './common.mjs';

const providers = {native:'rea-ghidra','js-archive':'rea','video-metadata':'ffprobe','video-breakdown':'rea-video'};

async function intact(dir,name,record) {
  let file;
  try {
    file = await open(path.join(dir,name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = await file.stat();
    if (!stat.isFile() || stat.size!==record.bytes || !stat.size || stat.size>MAX_EVIDENCE) return false;
    const hash=createHash('sha256');
    let total=0;
    for await (const chunk of file.createReadStream({autoClose:false})) {
      total+=chunk.length;
      if(total>stat.size) return false;
      hash.update(chunk);
    }
    return total===stat.size && hash.digest('hex')===record.sha256;
  } catch { return false; }
  finally { await file?.close(); }
}

// Caller has already verified the signed lease. Never use receipt paths as input.
export async function review(c,r,dir) {
  const checks=[];
  function check(knight,squire,ok) {
    checks.push({knight,squire,passed:Boolean(ok)});
  }
  const bound=r.tenant===c.tenant && r.job===c.job && r.scope===c.scope && r.target_sha256===c.sha256;
  check('Sir Percival','Seal',bound);
  check('Sir Percival','Compass',r.provider===providers[c.scope] && /^sha256:[a-f0-9]{64}$/.test(r.provider_build??''));
  const names=['evidence.json'];
  if(c.scope==='video-breakdown') names.push('VIDEO.md');
  const files=r.artifacts;
  const inventory=Array.isArray(files) && files.length===names.length &&
    names.every(name=>files.some(item=>item?.name===name));
  check('Dame Lynette','Ledger',inventory);
  let valid=bound && inventory;
  for(const name of names) {
    if(valid) valid=await intact(dir,name,files.find(item=>item.name===name));
  }
  check('Dame Lynette','Checksum',valid);
  check('Sir Bedivere','Clock',Date.parse(r.started)<=Date.parse(r.finished) && Date.parse(r.finished)<=Date.now());
  check('Sir Bedivere','Witness',r.schema==='camelot.revenant.receipt.v1' &&
    r.state==='collected_pending_review' && r.confirmed===false &&
    Array.isArray(r.limitations) && r.limitations.some(x=>typeof x==='string' && x.trim()) &&
    typeof r.authorization_verdict==='string' && /^[A-Za-z0-9_-]{1,80}$/.test(r.authorization_verdict));
  return {job:c.job,state:checks.every(x=>x.passed)?'pending_anya_review':'hold',confirmed:false,checks};
}
