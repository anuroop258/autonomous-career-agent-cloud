// Only source locations and static configuration codes may leave private logs.
const files=new Set(['src/application/common/cloud_checkpoint.py','company_fill.py','tools/event_preview_worker.py','cloud_submit.py','submission_adapter.py','src/application/ats/runner.py','src/application/ats/state.py','src/application/common/ai_form_engine.py','src/application/common/answer_ledger.py','company_website_agent.py','runtime.py','human_intervention.py']);
const codes=new Set(['EVENT_APPROVED_HOSTS_MISSING','EVENT_APPROVED_HOSTS_INVALID']);
export function engineDiagnostic(result){
 const trace=result?.engine_trace;
 return {
  configuration_error:codes.has(result?.configuration_error)?result.configuration_error:null,
  engine_trace:{frames:Array.isArray(trace?.frames)?trace.frames.filter(f=>files.has(f?.file)&&Number.isInteger(f?.line)&&f.line>0&&f.line<=1000000).slice(-20).map(f=>({file:f.file,line:f.line})):[],configuration_error:codes.has(trace?.configuration_error)?trace.configuration_error:null}
 };
}

export function verificationDiagnostic(value){
 if(!value||!/^[A-Z_]{1,80}$/.test(value.reason_code||''))return null;
 const out={reason_code:value.reason_code,error_type:/^[A-Za-z_]{1,80}$/.test(value.error_type||'')?value.error_type:null,http_status:Number.isInteger(value.http_status)?value.http_status:null};
 const m=value.metadata, fields=['title','company','description'];
 if(m&&Array.isArray(m.failed_fields)&&fields.every(k=>Number.isInteger(m.field_lengths?.[k])&&m.field_lengths[k]>=0&&m.field_lengths[k]<=40000)){
  out.metadata={failed_fields:fields.filter(k=>m.failed_fields.includes(k)),field_lengths:Object.fromEntries(fields.map(k=>[k,m.field_lengths[k]])),description_minimum:200};
 }
 return out;
}
