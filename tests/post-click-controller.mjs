// Local fixture transport. Use the real controller functions with SQLite and no network.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { onRequestPost } from '../functions/api/submission-intent.js';
import { handle } from '../functions/_lib/event_delivery_preview.js';
const [file, endpoint] = process.argv.slice(2);
const sql = new DatabaseSync(file);
const DB = {prepare(query) {
  let stmt; try { stmt=sql.prepare(query); } catch(e) { console.error(e.message); throw e; }
  return {all:async()=>({success:true,results:stmt.all()}),bind(...args) {return {
    first: async () => stmt.get(...args),
    all: async () => ({success:true, results:stmt.all(...args)}),
    run: async () => stmt.run(...args)
  }}};
}};
const key='fixture-key'.repeat(4);
const env={DB, EVENT_WORKER_KEY:key,EVENT_PREVIEW_ENABLED:'1',EVENT_AUTO_SUBMIT_ENABLED:'1'};
const request=new Request('https://fixture.invalid/api',{method:'POST',headers:{'X-Event-Key':key},body:readFileSync(0,'utf8')});
const response=endpoint==='intent'?await onRequestPost({request,env}):await handle({request,env},'worker');
console.log(JSON.stringify([response.status,await response.json()]));
sql.close();
