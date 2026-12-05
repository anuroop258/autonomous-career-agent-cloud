const id=/^[A-Za-z0-9_-]{1,100}$/;
const label=/^[A-Za-z0-9_:-]{1,100}$/;
const encoder=new TextEncoder();
const decoder=new TextDecoder();
export const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'}});
export function equal(a,b){if(typeof a!=='string'||!a.length||typeof b!=='string')return false;let d=a.length^b.length;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^(b.charCodeAt(i)||0);return d===0;}
export function validate(b){
 if(!b||typeof b!=='object'||Array.isArray(b)||!id.test(b.task_id||'')||!id.test(b.lease||'')||!Number.isSafeInteger(b.sequence)||b.sequence<1||b.sequence>10000||typeof b.terminal!=='boolean'||!label.test(b.stage||'')||!['railway','apify'].includes(b.provider)||!Array.isArray(b.tabs)||b.tabs.length>12) return null;
 if(b.outcome!=null&&!label.test(b.outcome))return null;
 if(b.error!=null&&!label.test(b.error))return null;
 const tabs=[];
 for(const t of b.tabs){
  if(!t||typeof t.title!=='string'||t.title.length>300||typeof t.url!=='string'||t.url.length>2000)return null;
  let url=t.url;
  if(url!=='about:blank'){try{const u=new URL(url);if(!['http:','https:'].includes(u.protocol)||u.username||u.password)return null;url=u.origin+u.pathname;}catch{return null;}}
  tabs.push({title:t.title,url});
 }
 const selected=b.selected;
 if(selected!==null&&(!Number.isInteger(selected)||selected<0||selected>=tabs.length))return null;
 const jpeg=b.jpeg;
 if(jpeg!==null&&(typeof jpeg!=='string'||jpeg.length>280000||!/^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(jpeg)||selected===null))return null;
 if(!['captured','previous','unavailable'].includes(b.capture_status)|| (b.captured_at!==null&&(!Number.isSafeInteger(b.captured_at)||b.captured_at<0)))return null;
 if((b.capture_status==='unavailable')!==(b.captured_at===null))return null;
 return {stage:b.stage,provider:b.provider,outcome:b.outcome??null,error:b.error??null,tabs,selected,jpeg,capture_status:b.capture_status,captured_at:b.captured_at};
}
function encode(bytes){let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s);}
const decode=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
async function key(secret){return crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',encoder.encode('career-browser-observation-v1:'+secret)),'AES-GCM',false,['encrypt','decrypt']);}
export async function seal(secret,value,identity){
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(identity)},await key(secret),encoder.encode(JSON.stringify(value)));
 return encode(iv)+'.'+encode(new Uint8Array(cipher));
}
export async function unseal(secret,value,identity){
 const [iv,cipher]=value.split('.');
 return JSON.parse(decoder.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(iv),additionalData:encoder.encode(identity)},await key(secret),decode(cipher))));
}
