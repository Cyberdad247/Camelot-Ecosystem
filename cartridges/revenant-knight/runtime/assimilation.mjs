// SPDX-License-Identifier: MIT
import {verify,createPublicKey} from 'node:crypto';
import path from 'node:path';
import {boundedRead,digest} from './common.mjs';
import {review} from './council.mjs';

const stages = [
  ['Discover','Merlin','RP3','DL1'],
  ['Authorize','Gideon','RP1','DL0'],
  ['Deconstruct','REVENANT','RP6','DL2'],
  ['Verify','Anya','RP1','DL3'],
  ['Abstract','Arthur','RP4','DL2'],
  ['Forge','Sir Forge','RP6','DL4'],
  ['Validate','Sir Sentinel','RP1','DL3'],
  ['Crystallize','Lady Mnemosyne','RP4','DL5'],
  ['Evolve','Sir Link','RP2','DL5']
];
const layers=['V0_SINGULARITY','V1_HORIZON','V2_SKELETON','V3_SHIELD','V4_FOUNDATION','L5_RECURSIVE_FREQUENCY'];
const outputs=['','','','review','specification','build','test_report','redacted_summary','next_review'];
export async function assimilate(cfg,c,r,dir) {
  const council=await review(c,r,dir);
  const stagesView=stages.map(([name,owner,plane,layer])=>({
    name,owner,plane,layer,vkg:layers[Number(layer[2])],status:'waiting'
  }));
  const result={protocol:'//assimilation',version:1,job:c.job,tenant:c.tenant,scope:c.scope,
    state:'hold',published:false,council,stages:stagesView};
  if(council.state!=='pending_anya_review'||c.expires<=Date.now()/1000)return result;
  const binding=digest(JSON.stringify(r));
  result.receipt_sha256=binding;
  stagesView.slice(0,3).forEach(s=>s.status='observed');
  let previous=binding;
  const records=[];
  for(let i=3;i<stages.length;i++){
    const gate=stagesView[i];
    const challenge={protocol:'revenant-decision-v1',tenant:c.tenant,job:c.job,
      receipt:binding,previous,stage:gate.name,owner:gate.owner,output:outputs[i]};
    result.next=challenge;
    gate.status='awaiting_signature';
    result.state='awaiting_'+outputs[i];
    if(!cfg.decisions)return result;
    const root=path.join(cfg.decisions,c.tenant,c.job);
    const file=path.join(root,gate.name+'.json');
    let raw;
    try{raw=await boundedRead(file,8192);}
    catch(e){if(e.code==='ENOENT')return result;gate.status='invalid';result.state='hold';return result;}
    try{
      const key=createPublicKey(await boundedRead(path.join(cfg.decisions,'keys',gate.name+'.pem'),8192));
      const sig=await boundedRead(file+'.sig',64);
      if(key.asymmetricKeyType!=='ed25519'||!verify(null,raw,key,sig))throw Error();
      const d=JSON.parse(raw);
      if(Object.entries(challenge).some(([k,v])=>d[k]!==v)||
         !/^[a-f0-9]{64}$/.test(d.output_sha256??'')||typeof d.output_sha256!=='string'||
         !['accept','reject'].includes(d.decision))throw Error();
      previous=digest(raw);
      gate.decision_sha256=previous;
      gate.status=d.decision==='accept'?'attested':'rejected';
      if(gate.status==='rejected'){result.state='hold';return result;}
      records.push({stage:gate.name,output:outputs[i],sha256:d.output_sha256});
    }catch{gate.status='invalid';result.state='hold';return result;}
  }
  delete result.next;
  result.state='ready_for_human_handoff';
  result.compendium={notebook_id:'revenant-'+c.tenant,title:'Revenant evidence index',
    domain:'revenant',governing_knight:'LADY_MNEMOSYNE',
    new_knowledge:[{job:c.job,receipt:binding,chain:previous,records}]};
  return result;
}
