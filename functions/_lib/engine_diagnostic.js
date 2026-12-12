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

const operation=/^(?:initializing|restoring_private_state|private_file_preflight|loading_original_worker|claiming_task|checking_history|independent_verification|starting_browser|original_fill_worker|waiting_for_human|resuming_original_tab|capturing_browser_session|measuring_resources|stopping_browser_before_snapshot|encrypting_private_state|returning_result|final_form_check|reserving_intent|click_authorization|final_recheck|submit_click|employer_response|receipt_persistence|receipt_acknowledgement|receipt_confirmed|question_fill|question_fill_complete|model_wait|model_wait_expired|final_gemini_scan|final_gemini_scan_complete|dedicated_entry|field_inventory|standard_fields|required_field_audit|unavailable)$/;
export function failureDiagnostic(value){
 if(!value||typeof value!=='object')return null;
 const worker_stage=operation.test(value.worker_stage||'')?value.worker_stage:null;
 const code=value.failure_reason;
 const reason=typeof code==='string'&&(/^(?:POST_SUBMIT_(?:CAPTCHA_REQUIRED|OTP_REQUIRED|EMPLOYER_RESPONSE_TIMEOUT|VALIDATION_ERROR)|(?:FINAL_FORM_CHECK|CLICK_AUTHORIZATION|FINAL_RECHECK|SUBMIT_CLICK|EMPLOYER_RESPONSE|RECEIPT_PERSISTENCE|RECEIPT_ACKNOWLEDGEMENT)_[A-Za-z]{1,40}(?:Error|Exception))$/.test(code)||code==='LOCAL_ATS_LEASE_LOST'||worker_stage&&['TIMEOUT_AT_','RECOVERABLE_ERROR_AT_','FORM_ERROR_AT_'].some(prefix=>code===prefix+worker_stage.toUpperCase()))?code:null;
 const error_type=/^[A-Za-z_]{1,60}(?:Error|Exception)$/.test(value.worker_error_type||value.error_type||'')?value.worker_error_type||value.error_type:null;
 const field=fieldDiagnostic(value.field_failure);
 const frames=engineDiagnostic(value).engine_trace.frames;
 if(!worker_stage&&!reason&&!error_type&&!field&&!frames.length)return null;
 return {worker_stage,failure_reason:reason,worker_error_type:error_type,field_failure:field,engine_trace:{frames}};
}

export function fieldDiagnostic(value){
 if(!value||typeof value!=='object')return null;
 const out={};
 for(const k of ['field_index','source_line'])if(Number.isInteger(value[k])&&value[k]>0&&value[k]<=1000000)out[k]=value[k];
 for(const k of ['operation','source_function','control_type','semantic','reason','error_type'])if(typeof value[k]==='string'&&/^[A-Za-z_][A-Za-z0-9_]{0,79}$/.test(value[k]))out[k]=value[k];
 if(files.has(value.source_file))out.source_file=value.source_file;
 if(typeof value.field_label==='string')out.field_label=value.field_label.replace(/[^\s@]+@[^\s@]+|https?:\/\/\S+|\b\d{7,}\b/g,'[redacted]').replace(/\s+/g,' ').trim().slice(0,180);
 return Object.keys(out).length?out:null;
}
