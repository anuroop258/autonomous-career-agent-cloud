// Existing integration-key middleware authenticates workflow result updates.
const reply=(d,status=200)=>Response.json(d,{status,headers:{'Cache-Control':'no-store, private'}});
const allowed=new Set(['no_eligible_vacancy','workflow_failed','completed','persistence_incomplete','review_ready','action_required','state_conflict','unregistered_board','unsupported_job_url','manual_target_not_eligible','manual_source_unavailable','manual_target_not_listed','manual_already_applied','manual_target_excluded']);
export async function onRequestPost({request,env}){
 let b;try{b=await request.json()}catch{return reply({detail:'Invalid result'},400)}
 if(!b||Object.keys(b).length!==2||typeof b.workspace_id!=='string'||!/^[a-f0-9]{32}$/.test(b.workspace_id)||!allowed.has(b.status))return reply({detail:'Invalid result'},400);
 try{
  const row=await env.DB.prepare("UPDATE visible_fill_requests SET status=? WHERE workspace_id=? AND status IN ('accepted','executing') RETURNING workspace_id").bind(b.status,b.workspace_id).first();
  return row?reply({ok:true}):reply({detail:'No active dispatch'},409)
 }catch{return reply({detail:'Result persistence unavailable'},503)}
}
