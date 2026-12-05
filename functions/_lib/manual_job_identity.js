// Strict hosted ATS identity; never fetch a supplied URL directly.
export function manualJobIdentity(value){
 if(typeof value!=='string'||value.length>2048||!/^https:\/\/[A-Za-z0-9.-]+\/[A-Za-z0-9_\/-]+$/.test(value))return null;
 let u;try{u=new URL(value)}catch{return null}
 if(u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash)return null;
 const p=u.pathname.replace(/^\/|\/$/g,'').split('/');
 if(!/^[A-Za-z0-9_-]{1,128}$/.test(p[0]))return null;
 if(['job-boards.greenhouse.io','boards.greenhouse.io'].includes(u.hostname)&&p.length===3&&p[1]==='jobs'&&/^\d+$/.test(p[2]))return ['greenhouse',p[0],p[2]].join(':');
 if(['jobs.lever.co','jobs.ashbyhq.com'].includes(u.hostname)&&(p.length===2||p.length===3&&(p[2]==='apply'||(u.hostname==='jobs.ashbyhq.com'&&p[2]==='application')))&&/^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$/.test(p[1]))return [u.hostname==='jobs.lever.co'?'lever':'ashby',p[0],p[1].toLowerCase()].join(':');
 return null;
}
export function matchesManualTarget(target,candidate){
 const id=manualJobIdentity(target);if(!id||!candidate)return false;
 return [candidate.job_url,candidate.target_url].every(u=>manualJobIdentity(u)===id);
}
export const targetSchema='CREATE TABLE IF NOT EXISTS visible_fill_targets (workspace_id TEXT PRIMARY KEY, job_url TEXT NOT NULL)';

// Send a canonical Ashby posting URL to the pinned V7 Python identity parser.
export function normalizeManualTarget(value){
 if(typeof value!=='string'||value.length>2048)return null;
 let u;try{u=new URL(value)}catch{return null}
 if(u.hash||u.username||u.password||u.port||u.protocol!=='https:'||!/^https:\/\/[A-Za-z0-9.-]+\//.test(value))return null;
 const tracking=/^(utm_(source|medium|campaign|term|content|id)|gh_src|lever-source|source|ref)$/;
 for(const key of u.searchParams.keys())if(!tracking.test(key))return null;
 const clean=value.split('?')[0];
 const id=manualJobIdentity(clean);if(!id)return null;
 if(id.startsWith('ashby:')){const [,board,uuid]=id.split(':');return 'https://jobs.ashbyhq.com/'+board+'/'+uuid;}
 return clean;
}
// Match UUID across all Ashby aliases, preserving the existing quarantine boundary.
export function matchesQuarantinedPosting(value,payload){
 const id=manualJobIdentity(value);if(!id)return false;
 for(const old of [payload?.job_url,payload?.target_url]){
  const previous=manualJobIdentity(old);
  if(previous===id)return true;
  if(id.startsWith('ashby:')&&previous?.startsWith('ashby:')&&previous.split(':')[2]===id.split(':')[2])return true;
 }
 return false;
}
