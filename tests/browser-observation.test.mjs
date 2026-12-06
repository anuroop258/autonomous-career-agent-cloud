import test from 'node:test';
import assert from 'node:assert/strict';
import {validate,seal,unseal,equal} from '../functions/_lib/browser_observation.js';
const packet={task_id:'t',lease:'l',sequence:1,terminal:false,stage:'original_fill_worker',provider:'railway',tabs:[{title:'Application',url:'https://jobs.example/form?secret=1#x'}],selected:null,jpeg:null,capture_status:'captured',captured_at:100};
test('URLs are sanitized and invalid targets rejected',()=>{assert.equal(validate(packet).tabs[0].url,'https://jobs.example/form');assert.equal(validate({...packet,tabs:[{title:'x',url:'file:///etc/passwd'}]}),null);});
test('bounds and screenshot selection enforced',()=>{assert.equal(validate({...packet,sequence:0}),null);assert.equal(validate({...packet,jpeg:'/9j/abcd'}),null);assert.equal(validate({...packet,tabs:Array(13).fill(packet.tabs[0])}),null);});
test('authenticated encryption binds evidence to task attempt',async()=>{const v=validate(packet),c=await seal('a'.repeat(32),v,'t:1');assert.deepEqual(await unseal('a'.repeat(32),c,'t:1'),v);await assert.rejects(unseal('a'.repeat(32),c,'t:2'));await assert.rejects(unseal('b'.repeat(32),c,'t:1'));});
test('credential comparison fails closed',()=>{assert.equal(equal('',''),false);assert.equal(equal('abc','ab'),false);assert.equal(equal('abc','abc'),true);});
