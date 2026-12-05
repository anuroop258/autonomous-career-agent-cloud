// Trusted, provider-specific final-form adapters must implement this contract.
export const providerIdentity=(value)=>{
 try{
  const u=new URL(value);
  if(u.protocol!=='https:'||u.username||u.password||u.port)return null;
  let m;
  if(u.hostname==='jobs.ashbyhq.com'&&(m=u.pathname.match(/^\/([a-z0-9_-]+)\/([a-f0-9-]{36})(?:\/application)?\/?$/i))&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(m[2]))return 'ashby:'+m[1].toLowerCase()+':'+m[2].toLowerCase();
  if(u.hostname==='jobs.lever.co'&&(m=u.pathname.match(/^\/([a-z0-9_-]+)\/([a-f0-9-]{36})(?:\/apply)?\/?$/i))&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(m[2]))return 'lever:'+m[1].toLowerCase()+':'+m[2].toLowerCase();
  if(['boards.greenhouse.io','job-boards.greenhouse.io'].includes(u.hostname)&&(m=u.pathname.match(/^\/([a-z0-9_-]+)\/jobs\/(\d+)\/?$/i)))return 'greenhouse:'+m[1].toLowerCase()+':'+m[2];
 }catch{}
 return null;
};
const id=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(v);
export function validateReadiness(b){
 return !!b&&id(b.task_id)&&id(b.lease)&&b.mode==='authorized_submit'&&
 b.resume_verified===true&&b.required_fields_verified===true&&b.same_tab===true&&
 b.human_challenge===false&&b.final_control_verified===true&&
 b.history_clear===true&&typeof b.observed_url==='string'&&b.observed_url.length<=8192&&!!providerIdentity(b.observed_url);
}
export function validateEvidence(b){
 return !!b&&id(b.task_id)&&id(b.lease)&&id(b.permit)&&
 ['employer_confirmation','provider_receipt'].includes(b.confirmation_kind)&&
 typeof b.evidence_sha256==='string'&&/^[a-f0-9]{64}$/.test(b.evidence_sha256)&&
 typeof b.observed_url==='string'&&b.observed_url.length<=8192;
}
export function routeOutcome(outcome,count){
 if(count!==0)return 'submission_uncertain';
 if(['READY_TO_SUBMIT','ATS_REVIEW_READY'].includes(outcome))return 'review_ready';
 if(['CAPTCHA_REQUIRED','LOGIN_REQUIRED','AUTH_REQUIRED','OTP_REQUIRED','HUMAN_VERIFICATION_REQUIRED','AUTH_MANUAL_REQUIRED','HUMAN_VERIFICATION','SECURITY_CHECK'].includes(outcome))return 'human_verification_required';
 if(outcome==='ALREADY_APPLIED')return 'already_applied';
 if(['UNKNOWN','LEASE_EXPIRED','UNEXPECTED_SUBMISSION','SUBMITTED','SUBMISSION_UNCERTAIN','TIMEOUT'].includes(outcome))return 'submission_uncertain';
 if(['JOB_EXPIRED','JOB_REVERIFICATION_FAILED','STALE_VERIFICATION','APPLY_BUTTON_NOT_FOUND','FORM_NOT_READY','QUESTION_UNRESOLVED','RESUME_UPLOAD_FAILED','RESUME_UPLOAD_UNVERIFIED'].includes(outcome))return 'blocked';
 return 'action_required';
}
