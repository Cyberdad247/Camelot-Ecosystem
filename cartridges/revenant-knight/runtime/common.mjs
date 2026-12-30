// SPDX-License-Identifier: MIT
// Lightweight transport glue; the C++ guard independently re-verifies before execution.
import { createPublicKey, verify, createHash } from 'node:crypto';
import { readFile, lstat, mkdir, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';

export const SCOPES = ['native','js-archive','video-metadata','video-breakdown'];
export const MAX_ARTIFACT = 256 * 1024 * 1024;
export const MAX_EVIDENCE = 64 * 1024 * 1024;
export const digest = data => createHash('sha256').update(data).digest('hex');
export const tenantPattern = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const jobPattern = /^[a-f0-9]{32}$/;
export function decode(s,max) {
  if (typeof s !== 'string' || s.length > max*2 || !/^[A-Za-z0-9_-]+$/.test(s)) throw Error('invalid_encoding');
  const b = Buffer.from(s,'base64url');
  if (b.length > max || b.toString('base64url') !== s) throw Error('invalid_encoding');
  return b;
}
export function validateLease(payload,sig,key,tenant,now=Math.floor(Date.now()/1000)) {
  if (payload.length>1024 || sig.length!==64 || !verify(null,payload,key,sig)) throw Error('invalid_signature');
  const text=payload.toString('utf8'); const p=text.split('\n');
  if (!Buffer.from(text).equals(payload) || p.length!==8 || p[7]!=='' || p[0]!=='revenant-lease-v1' ||
      !tenantPattern.test(p[1]) || p[1]!==tenant || !jobPattern.test(p[2]) || !SCOPES.includes(p[3]) ||
      !/^[a-f0-9]{64}$/.test(p[4]) || !/^[0-9]{1,10}$/.test(p[5]) ||
      !/^[A-Za-z0-9_-]{1,80}$/.test(p[6])) throw Error('invalid_scope');
  const expires=Number(p[5]);
  if (expires<=now || expires>now+3600) throw Error('invalid_expiry');
  return {tenant:p[1],job:p[2],scope:p[3],sha256:p[4],expires,verdict:p[6]};
}
export async function boundedRead(file,max=MAX_EVIDENCE) {
  const s=await lstat(file);
  if (!s.isFile() || s.size>max) throw Error('invalid_file');
  const b=await readFile(file);
  if(b.length>max || b.length!==s.size) throw Error('invalid_file');
  return b;
}
export async function atomicWrite(file,data) {
  const tmp=file+'.tmp';
  await writeFile(tmp,data,{mode:0o600,flag:'wx'});
  await rename(tmp,file);
}
export async function config(env=process.env){
  const tenant=env.REVENANT_TENANT;
  if (!tenantPattern.test(tenant??'')) throw Error('REVENANT_TENANT required');
  if (!path.isAbsolute(env.REVENANT_DATA??'') || !path.isAbsolute(env.REVENANT_PUBLIC_KEY??'')) throw Error('absolute data/public key paths required');
  const root=path.join(env.REVENANT_DATA,tenant);
  await mkdir(root,{recursive:true,mode:0o700});
  const key=createPublicKey(await boundedRead(env.REVENANT_PUBLIC_KEY,8192));
  if (key.asymmetricKeyType!=='ed25519') throw Error('Ed25519 public key required');
  return {tenant,root,key,pub:env.REVENANT_PUBLIC_KEY};
}
export function leaseFromHeaders(headers,cfg){
  const payload=decode(headers['x-revenant-lease'],1024), sig=decode(headers['x-revenant-signature'],64);
  return {payload,sig,claims:validateLease(payload,sig,cfg.key,cfg.tenant)};
}
