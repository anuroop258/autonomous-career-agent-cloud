import test from 'node:test';
import assert from 'node:assert/strict';
import {createPollingCoordinator} from '../src/hooks/pollingCoordinator.mjs';
const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => {resolve=a; reject=b}); return {promise,resolve,reject}; };
const callbacks = (fetch, events) => ({fetch,success:v=>events.push(v),failure:e=>events.push(e.message),settled:()=>events.push('settled')});
test('old job result is discarded and next job starts immediately after it settles', async () => {
  const c=createPollingCoordinator(), a=deferred(), events=[]; let calls=0;
  c.start(); const first=c.refresh(callbacks(()=>a.promise,events));
  c.stop(); c.start(); const next=c.refresh(callbacks(async()=>{calls++;return 'job B'},events));
  assert.equal(calls,0); a.resolve('job A'); await Promise.all([first,next]);
  assert.deepEqual(events,['job B','settled']); assert.equal(calls,1);
});
test('old error cannot overwrite current query', async()=>{
  const c=createPollingCoordinator(), a=deferred(), events=[];
  c.start(); const first=c.refresh(callbacks(()=>a.promise,events)); c.stop(); c.start();
  const next=c.refresh(callbacks(async()=>42,events)); a.reject(Error('old error')); await Promise.all([first,next]);
  assert.deepEqual(events,[42,'settled']);
});
test('ordinary intervals coalesce; explicit refresh queues one fresh read',async()=>{
  const c=createPollingCoordinator(), a=deferred(), events=[]; let calls=0;
  c.start(); const cb=callbacks(()=>{calls++;return calls===1?a.promise:Promise.resolve('new')},events);
  const first=c.refresh(cb); assert.equal(c.refresh(cb),first);
  const next=c.refresh(cb,{force:true}); assert.notEqual(first,next); assert.equal(c.refresh(cb,{force:true}),next);
  a.resolve('old'); await Promise.all([first,next]); assert.equal(calls,2); assert.deepEqual(events,['old','settled','new','settled']);
});
test('unmount discards late results and cancels queued refresh',async()=>{
  const c=createPollingCoordinator(), a=deferred(), events=[]; let calls=0;
  c.start(); const first=c.refresh(callbacks(()=>a.promise,events));
  const queued=c.refresh(callbacks(async()=>{calls++;return 1},events),{force:true}); c.stop(); await queued; a.resolve(0); await first;
  assert.equal(calls,0); assert.deepEqual(events,[]);
});
test('current errors release the lock and the next poll recovers',async()=>{
  const c=createPollingCoordinator(), events=[]; c.start();
  await c.refresh(callbacks(async()=>{throw Error('network')},events)); await c.refresh(callbacks(async()=> 'recovered',events));
  assert.deepEqual(events,['network','settled','recovered','settled']);
});
