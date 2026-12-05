// Strict public hosted job identities; no arbitrary destination fetches.
const hostWorkday=/^[a-z0-9][a-z0-9-]{0,62}\.wd[0-9]{1,4}\.myworkdayjobs\.com$/;
const slug=/^[A-Za-z0-9_-]{1,128}$/;
const uuid=/^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$/;
const tracking=/^(utm_(source|medium|campaign|term|content|id)|gh_src|lever-source|source|ref|referrer|trid)$/;
function exact(value){
 if(typeof value!=='string'||value.length>2048||!/^[\x21-\x7e]+$/.test(value)||!/^https:\/\/[A-Za-z0-9.-]+\/[A-Za-z0-9_/-]+(?:\?[^#\s\\]*)?$/.test(value))return null;
 let u;try{u=new URL(value)}catch{return null}
 if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash)return null;
 if(u.searchParams.size>20||[...u.searchParams.keys()].some(k=>!tracking.test(k)))return null;
 const host=u.hostname,p=u.pathname.replace(/^\/+|\/+$/g,'').split('/');
 if(!p.length||p.some(v=>!slug.test(v)))return null;
 if(host==='jobs.ashbyhq.com'||host==='jobs.lever.co'){
  const provider=host==='jobs.ashbyhq.com'?'ashby':'lever';
  if(![2,3].includes(p.length)||!uuid.test(p[1])||(p.length===3&&!(p[2]==='apply'||provider==='ashby'&&p[2]==='application')))return null;
  return {url:'https://'+host+'/'+p[0]+'/'+p[1].toLowerCase(),id:[provider,p[0],p[1].toLowerCase()].join(':'),provider};
 }
 if(['boards.greenhouse.io','job-boards.greenhouse.io'].includes(host)){
  if(p.length!==3||p[1]!=='jobs'||!/^\d+$/.test(p[2]))return null;
  return {url:'https://job-boards.greenhouse.io/'+p.join('/'),id:['greenhouse',p[0],p[2]].join(':'),provider:'greenhouse'};
 }
 if(host==='apply.workable.com'){
  if(![3,4].includes(p.length)||p[1]!=='j'||!/^[a-fA-F0-9]{8,16}$/.test(p[2])||p.length===4&&p[3]!=='apply')return null;
  return {url:'https://'+host+'/'+p[0]+'/j/'+p[2].toUpperCase(),id:['workable',p[0].toLowerCase(),p[2].toUpperCase()].join(':'),provider:'workable'};
 }
 if(host==='jobs.smartrecruiters.com'){
  if(p.length!==2)return null;const m=p[1].match(/^([0-9]{6,24})(?:-[A-Za-z0-9_-]+)?$/);if(!m)return null;
  return {url:'https://'+host+'/'+p.join('/'),id:['smartrecruiters',p[0].toLowerCase(),m[1]].join(':'),provider:'smartrecruiters'};
 }
 if(hostWorkday.test(host)){
  const offset=/^[a-z]{2}(?:-[A-Z]{2})?$/.test(p[0])?1:0;
  if(p.length<offset+3||p[offset+1]!=='job')return null;
  let job=p.slice(offset+2);const i=job.indexOf('apply');if(i!==-1)job=job.slice(0,i);
  if(!job.length||job.length>8||!/_[A-Za-z0-9-]+$/.test(job.at(-1)))return null;
  return {url:'https://'+host+'/'+p.slice(0,offset+2).concat(job).join('/'),id:['workday',host,p[offset].toLowerCase(),job.at(-1).toLowerCase()].join(':'),provider:'workday'};
 }
 return null;
}
export function manualJobIdentity(value){
 // Retain the existing strict identity contract for callers that have not normalized tracking.
 if(typeof value!=='string'||value.includes('?')||value.includes('#'))return null;
 return exact(value)?.id??null;
}
export function normalizeManualTarget(value){return exact(value)?.url??null;}
export function extendedManualIdentity(value){
 const e=exact(value);return e&&['workday','workable','smartrecruiters'].includes(e.provider)?e:null;
}
export function matchesManualTarget(target,candidate){
 const id=manualJobIdentity(target);if(!id||!candidate)return false;
 return [candidate.job_url,candidate.target_url].every(u=>manualJobIdentity(u)===id);
}
export const targetSchema='CREATE TABLE IF NOT EXISTS visible_fill_targets (workspace_id TEXT PRIMARY KEY, job_url TEXT NOT NULL)';
export function matchesQuarantinedPosting(value,payload){
 const id=exact(value)?.id;if(!id)return false;
 for(const old of [payload?.job_url,payload?.target_url]){
  const previous=exact(old)?.id;if(previous===id)return true;
  if(id.startsWith('ashby:')&&previous?.startsWith('ashby:')&&previous.split(':')[2]===id.split(':')[2])return true;
 }
 return false;
}
