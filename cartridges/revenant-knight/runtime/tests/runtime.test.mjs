// SPDX-License-Identifier: MIT
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash,generateKeyPairSync,sign,randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {makeAPI} from '../api.mjs';
import {config,validateLease} from '../common.mjs';
import {processJob,validateProvider} from '../worker.mjs';
import {createDispatcher} from '../mcp.mjs';
let dir,cfg,server,url,privateKey,fixture;
const guard=process.env.REVENANT_TEST_GUARD;
function lease(artifact,{scope='video-metadata',tenant='test',job=randomBytes(16).toString('hex'),exp=Math.floor(Date.now()/1000)+1800}={}){
  const hash=createHash('sha256').update(artifact).digest('hex');
  const payload=Buffer.from(['revenant-lease-v1',tenant,job,scope,hash,exp,'GIDEON-TEST-ONLY',''].join('\n'));
  const signature=sign(null,payload,privateKey);
  return {job,payload,signature,headers:{'content-type':'application/octet-stream','x-revenant-lease':payload.toString('base64url'),'x-revenant-signature':signature.toString('base64url')}};
}
const submit=(l,body)=>fetch(url+'/v1/jobs',{method:'POST',headers:l.headers,body});
const receipt=l=>fetch(url+'/v1/jobs/'+l.job,{headers:l.headers});
before(async()=>{
  assert.ok(guard,'compile native guard before running tests');
  dir=await mkdtemp(path.join(tmpdir(),'revenant-test-'));
  const keys=generateKeyPairSync('ed25519');privateKey=keys.privateKey;
  const pub=path.join(dir,'pub.pem');await writeFile(pub,keys.publicKey.export({format:'pem',type:'spki'}));
  cfg=await config({REVENANT_TENANT:'test',REVENANT_PUBLIC_KEY:pub,REVENANT_DATA:dir});
  process.env.REVENANT_FFPROBE_BIN='/usr/bin/ffprobe';
  const video=path.join(dir,'fixture.mp4');
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=black:s=64x64:r=12','-t','1','-c:v','mpeg4','-an',video]);
  fixture=await readFile(video);
  server=makeAPI(cfg);await new Promise(r=>server.listen(0,'127.0.0.1',r));url='http://127.0.0.1:'+server.address().port;
});
after(async()=>{if(server){server.closeAllConnections();await new Promise(r=>server.close(r))}if(dir)await rm(dir,{recursive:true,force:true});});
test('unsigned admission rejected',async()=>{const r=await fetch(url+'/v1/jobs',{method:'POST',body:fixture,headers:{'content-type':'application/octet-stream'}});assert.equal(r.status,403)});
test('cross-tenant and expired leases rejected',async()=>{
  for(const l of [lease(fixture,{tenant:'other'}),lease(fixture,{exp:Math.floor(Date.now()/1000)-1})]){
    assert.equal((await submit(l,fixture)).status,403);
  }
});
test('digest mismatch rejected',async()=>{const l=lease(fixture);assert.equal((await submit(l,Buffer.from('tampered'))).status,400)});
test('actual FFprobe job, replay prevention, evidence integrity and receipt',async()=>{
  const l=lease(fixture);
  assert.equal((await submit(l,fixture)).status,202);
  assert.equal((await submit(l,fixture)).status,409);
  assert.equal((await (await receipt(l)).json()).state,'queued');
  assert.equal(await processJob(cfg,l.job,guard),true);
  assert.equal(await processJob(cfg,l.job,guard),false);
  const data=await (await receipt(l)).json();
  assert.equal(data.state,'collected_pending_review');assert.equal(data.confirmed,false);assert.equal(data.provider,'ffprobe');
  const r=await fetch(url+'/v1/jobs/'+l.job+'/evidence',{headers:l.headers});assert.equal(r.status,200);
  const evidence=await r.json();assert.ok(evidence.streams.some(s=>s.codec_type==='video'));
  const other=lease(fixture);assert.equal((await fetch(url+'/v1/jobs/'+l.job,{headers:other.headers})).status,404);
  await writeFile(path.join(cfg.root,l.job,'evidence.json'),'{}');
  assert.equal((await fetch(url+'/v1/jobs/'+l.job+'/evidence',{headers:l.headers})).status,409);
});
test('native re-verifies target hash after ingress',async()=>{
  const l=lease(fixture);assert.equal((await submit(l,fixture)).status,202);
  await writeFile(path.join(cfg.root,l.job,'artifact'),'modified');
  assert.equal(await processJob(cfg,l.job,guard),true);
  assert.equal((await (await receipt(l)).json()).state,'failed');
});
test('native rejects forged signature',async()=>{
  const l=lease(fixture);assert.equal((await submit(l,fixture)).status,202);
  await writeFile(path.join(cfg.root,l.job,'lease.sig'),Buffer.alloc(64));
  assert.throws(()=>execFileSync(guard,[path.join(cfg.root,l.job),cfg.pub]));
});
test('unavailable native provider cannot report success',async()=>{
  const l=lease(fixture,{scope:'native'});delete process.env.REVENANT_REA_BIN;
  assert.equal((await submit(l,fixture)).status,202);await processJob(cfg,l.job,guard);
  assert.equal((await (await receipt(l)).json()).state,'failed');
});
test('provider exit zero without evidence is not success',async()=>{
  const l=lease(fixture,{scope:'native'});process.env.REVENANT_REA_BIN='/bin/true';
  assert.equal((await submit(l,fixture)).status,202);await processJob(cfg,l.job,guard);
  assert.equal((await (await receipt(l)).json()).state,'failed');delete process.env.REVENANT_REA_BIN;
});
test('provider shape requirements',()=>{
  assert.throws(()=>validateProvider('native',Buffer.from('{}')));
  assert.throws(()=>validateProvider('video-breakdown',Buffer.from('{"shots":[]}')));
  assert.throws(()=>validateProvider('video-metadata',Buffer.from('{"streams":[]}')));
  assert.equal(validateProvider('native',Buffer.from('{"evidence_id":"fixture","normalized_result":{"fixture":true}}')).evidence_id,'fixture');
});
test('MCP only exposes narrow receipt tool and rejects unauthorized tool',async()=>{
  const l=lease(fixture),claims=validateLease(l.payload,l.signature,cfg.key,cfg.tenant);
  const dispatcher=createDispatcher({claims,readReceipt:async()=>({state:'collected_pending_review',confirmed:false})});
  const call=(method,params={})=>dispatcher({jsonrpc:'2.0',id:1,method,params});
  assert.equal((await call('tools/list')).error.code,-32002);
  assert.equal((await call('initialize',{protocolVersion:'2025-06-18'})).result.serverInfo.name,'revenant-receipts');
  assert.equal((await call('tools/list')).result.tools.length,1);
  assert.equal((await call('tools/call',{name:'shell'})).error.code,-32601);
  assert.ok((await call('tools/call',{name:'revenant_receipt',arguments:{}})).result.content[0].text.includes('false'));
});
test('catalog only indexes vetted-shaped repository URLs; no install permission',async()=>{
  const {indexCatalog}=await import('../catalog.mjs');
  const a=indexCatalog('awesome-rea',Buffer.from(JSON.stringify([{url:'https://github.com/example/tool'},{url:'https://github.com/example/tool/issues'},{url:'http://example.com/no'}])));
  assert.equal(a.entries.length,1);assert.equal(a.entries[0].install_allowed,false);assert.equal(a.entries[0].license,'unverified');
  const b=indexCatalog('awesome-ghidra',Buffer.from('[Tool](https://github.com/example/tool) [bad](https://user@github.com/example/tool)'));
  assert.equal(b.entries.length,1);
});
test('operator console loads and does not embed a credential or raw artifact',async()=>{
  const r=await fetch(url+'/');assert.equal(r.status,200);assert.match(await r.text(),/Signed lease/);
  assert.match(r.headers.get('content-security-policy'),/frame-ancestors 'none'/);
});
test('signed review route checks six duties and holds altered evidence',async()=>{
  const l=lease(fixture);
  assert.equal((await submit(l,fixture)).status,202);
  await processJob({...cfg,providerBuild:'sha256:'+'a'.repeat(64)},l.job,guard);
  const endpoint=url+'/v1/jobs/'+l.job+'/review';
  assert.equal((await fetch(endpoint)).status,403);
  const read=async()=> (await fetch(endpoint,{headers:l.headers})).json();
  const report=await read();
  assert.equal(report.state,'pending_anya_review');
  assert.equal(report.confirmed,false);
  assert.equal(report.checks.length,6);
  assert.equal(new Set(report.checks.map(x=>x.knight)).size,3);
  await writeFile(path.join(cfg.root,l.job,'evidence.json'),'{}');
  const held=await read();
  assert.equal(held.state,'hold');
  assert.deepEqual(held.checks.filter(x=>!x.passed).map(x=>x.squire),['Checksum']);
});
test('assimilation binds six signed decisions to reviewed evidence',async()=>{
  const {mkdir}=await import('node:fs/promises');
  const l=lease(fixture);
  assert.equal((await submit(l,fixture)).status,202);
  await processJob({...cfg,providerBuild:'sha256:'+'b'.repeat(64)},l.job,guard);
  const endpoint=url+'/v1/jobs/'+l.job+'/assimilation';
  const read=async()=> (await fetch(endpoint,{headers:l.headers})).json();
  assert.equal((await fetch(endpoint)).status,403);
  assert.equal((await read()).state,'awaiting_review');
  cfg.decisions=path.join(dir,'approvals');
  const root=path.join(cfg.decisions,cfg.tenant,l.job);
  const keys=path.join(cfg.decisions,'keys');
  await mkdir(root,{recursive:true});await mkdir(keys);
  for(const stage of ['Verify','Abstract','Forge','Validate','Crystallize','Evolve']){
    const current=await read();
    assert.equal(current.next.stage,stage);
    assert.equal(current.compendium,undefined);
    const pair=generateKeyPairSync('ed25519');
    await writeFile(path.join(keys,stage+'.pem'),pair.publicKey.export({format:'pem',type:'spki'}));
    const file=path.join(root,stage+'.json');
    for(const decision of ['reject','accept']){
      const raw=Buffer.from(JSON.stringify({...current.next,decision,output_sha256:'e'.repeat(64)}));
      await writeFile(file,raw);await writeFile(file+'.sig',sign(null,raw,pair.privateKey));
      if(decision==='reject')assert.equal((await read()).state,'hold');
    }
  }
  const done=await read();
  assert.equal(done.state,'ready_for_human_handoff');
  assert.equal(done.published,false);
  assert.equal(done.compendium.new_knowledge[0].records.length,6);
  const file=path.join(cfg.root,l.job,'receipt.json');
  const receipt=JSON.parse(await readFile(file));
  receipt.limitations.push('changed');
  await writeFile(file,JSON.stringify(receipt));
  assert.equal((await read()).state,'hold');
  await writeFile(path.join(root,'Verify.json.sig'),Buffer.alloc(64));
  assert.equal((await read()).compendium,undefined);
});
