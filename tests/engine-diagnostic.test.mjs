import test from 'node:test';
import assert from 'node:assert/strict';
import {engineDiagnostic} from '../functions/_lib/engine_diagnostic.js';
test('sanitized trace cannot expose extra fields, paths or exception text',()=>{
 const safe=engineDiagnostic({configuration_error:'EVENT_APPROVED_HOSTS_MISSING',engine_trace:{frames:[{file:'company_fill.py',line:434,secret:'private answer'},{file:'/private/resume.pdf',line:1},{file:'company_fill.py',line:'2'},{file:'company_fill.py',line:-1}],configuration_error:'PRIVATE_TOKEN',secret:'cookie'}});
 assert.deepEqual(safe,{configuration_error:'EVENT_APPROVED_HOSTS_MISSING',engine_trace:{frames:[{file:'company_fill.py',line:434}],configuration_error:null}});
});
test('missing or malformed trace stays bounded and empty',()=>{
 assert.deepEqual(engineDiagnostic({engine_trace:{frames:'password'},configuration_error:'password'}),{configuration_error:null,engine_trace:{frames:[],configuration_error:null}});
 assert.equal(engineDiagnostic({engine_trace:{frames:Array(100).fill({file:'company_fill.py',line:72})}}).engine_trace.frames.length,20);
});
