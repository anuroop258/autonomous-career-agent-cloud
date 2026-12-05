// Encrypted portal storage, independent of the public dashboard snapshot.
const allowed=new Set(['naukri','linkedin','indeed','shine','timesjobs','glassdoor']);
const response=(d,status=200)=>Response.json(d,{status,headers:{'Cache-Control':'no-store, private'}});
const eq=(a,b)=>{if(typeof a!=='string'||a.length<32||typeof b!=='string')return false;let n=a.length^b.length;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^(b.charCodeAt(i)||0);return n===0;};
const schema="CREATE TABLE IF NOT EXISTS private_portal_sessions (portal TEXT PRIMARY KEY, revision TEXT NOT NULL, ciphertext TEXT NOT NULL, updated_at INTEGER NOT NULL)";
export async function onRequestPost({request,env}){
 if(!env.DB||!eq(env.RAILWAY_RUNNER_API_KEY,(request.headers.get('Authorization')||'').replace(/^Bearer /,'')))return response({detail:'Unauthorized'},401);
 if(!(request.headers.get('Authorization')||'').startsWith('Bearer '))return response({detail:'Unauthorized'},401);
 const reader=request.body?.getReader();if(!reader)return response({detail:'Missing body'},400);
 let b;try{const chunks=[];let n=0;while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>350000){await reader.cancel();return response({detail:'State limit'},413);}chunks.push(value);}const data=new Uint8Array(n);let i=0;for(const chunk of chunks){data.set(chunk,i);i+=chunk.length;}b=JSON.parse(new TextDecoder().decode(data));}catch{return response({detail:'Invalid JSON'},400);}
 if(!b||!allowed.has(b.portal)||!['load','save'].includes(b.action))return response({detail:'Invalid portal request'},400);
 try{
  // Additive, isolated schema; never reset or rewrite application history.
  await env.DB.prepare(schema).run();
  if(b.action==='load'){
   if(Object.keys(b).length!==2)return response({detail:'Invalid load request'},400);
   const row=await env.DB.prepare('SELECT revision,ciphertext FROM private_portal_sessions WHERE portal=?').bind(b.portal).first();
   return response({revision:row?.revision??null,ciphertext:row?.ciphertext??null});
  }
  if(Object.keys(b).some(k=>!['action','portal','revision','ciphertext'].includes(k))||!(b.revision===null||typeof b.revision==='string'&&/^[a-f0-9]{32}$/.test(b.revision))||typeof b.ciphertext!=='string'||b.ciphertext.length<100||b.ciphertext.length>340000||!/^gAAAA[A-Za-z0-9_-]+={0,2}$/.test(b.ciphertext))return response({detail:'Invalid encrypted state'},400);
  const revision=crypto.randomUUID().replaceAll('-','');
  const now=Math.floor(Date.now()/1000);
  const row=b.revision===null?await env.DB.prepare('INSERT INTO private_portal_sessions(portal,revision,ciphertext,updated_at) VALUES(?,?,?,?) ON CONFLICT(portal) DO NOTHING RETURNING revision').bind(b.portal,revision,b.ciphertext,now).first():await env.DB.prepare('UPDATE private_portal_sessions SET revision=?,ciphertext=?,updated_at=? WHERE portal=? AND revision=? RETURNING revision').bind(revision,b.ciphertext,now,b.portal,b.revision).first();
  return row?response({revision:row.revision}):response({detail:'Newer session exists; reload before saving'},409);
 }catch{return response({detail:'Encrypted session store unavailable'},503);}
}
