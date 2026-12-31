'use strict';
const $=id=>document.getElementById(id);
let jobId=null;
function headers(){
  const lease=$('lease').value.trim(),sig=$('sig').value.trim();
  const payload=atob(lease.replace(/-/g,'+').replace(/_/g,'/'));
  const p=payload.split('\n');if(p[0]!=='revenant-lease-v1'||!/^[a-f0-9]{32}$/.test(p[2]))throw Error('Invalid lease format');
  jobId=p[2];return {'X-Revenant-Lease':lease,'X-Revenant-Signature':sig};
}
function display(body){$('state').textContent=body.state??body.error??'Response';$('output').textContent=JSON.stringify(body,null,2);$('download').disabled=body.state!=='collected_pending_review';}
async function run(fn){$('submit').disabled=$('refresh').disabled=true;try{await fn()}catch(e){display({error:e.message})}finally{$('submit').disabled=$('refresh').disabled=false}}
$('submit').onclick=()=>run(async()=>{const h=headers(),file=$('artifact').files[0];if(!file)throw Error('Choose an artifact');const b=await fetch('/v1/jobs',{method:'POST',headers:{...h,'Content-Type':'application/octet-stream'},body:file});display(await b.json());});
$('refresh').onclick=()=>run(async()=>{const h=headers(),b=await fetch('/v1/jobs/'+jobId,{headers:h});display(await b.json());});
$('download').onclick=()=>run(async()=>{const h=headers(),r=await fetch('/v1/jobs/'+jobId+'/evidence',{headers:h});if(!r.ok)throw Error('Evidence unavailable');const url=URL.createObjectURL(await r.blob()),a=document.createElement('a');a.href=url;a.download='evidence.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
$('review').onclick=()=>run(async()=>{
  const h=headers();
  const response=await fetch('/v1/jobs/'+jobId+'/review',{headers:h});
  display(await response.json());
});
$('assimilation').onclick=()=>run(async()=>{
  const h=headers();
  const response=await fetch('/v1/jobs/'+jobId+'/assimilation',{headers:h});
  display(await response.json());
});
