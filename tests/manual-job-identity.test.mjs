import test from 'node:test';import assert from 'node:assert/strict';import {manualJobIdentity,matchesManualTarget} from '../functions/_lib/manual_job_identity.js';
const hevo='https://jobs.lever.co/hevodata/4eccaf98-ba19-42ea-b040-e0976d4dadfe';
test('same posting aliases are accepted',()=>{assert.equal(manualJobIdentity(hevo),manualJobIdentity(hevo+'/apply'));assert.equal(matchesManualTarget(hevo,{job_url:hevo,target_url:hevo+'/apply'}),true)});
test('different board or identity cannot execute',()=>{assert.equal(matchesManualTarget(hevo,{job_url:hevo.replace('hevodata','other'),target_url:hevo+'/apply'}),false)});
test('reject arbitrary, credentials, query, fragment, unsupported or traversal URLs',()=>{for(const x of ['https://example.com/x','http://jobs.lever.co/x','https://evil@jobs.lever.co/x',hevo+'?x=y',hevo+'#x',hevo+'/../apply','https://jobs.lever.co/x'])assert.equal(manualJobIdentity(x),null)});
test('greenhouse alternate host canonical identity',()=>assert.equal(manualJobIdentity('https://boards.greenhouse.io/acme/jobs/123'),manualJobIdentity('https://job-boards.greenhouse.io/acme/jobs/123')));
