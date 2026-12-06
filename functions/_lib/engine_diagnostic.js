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
