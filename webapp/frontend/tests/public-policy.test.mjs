import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
const privacy=readFileSync(new URL('../public/privacy.html',import.meta.url),'utf8');
const terms=readFileSync(new URL('../public/terms.html',import.meta.url),'utf8');
const layout=readFileSync(new URL('../src/components/Layout.tsx',import.meta.url),'utf8');
test('standalone public policy and terms are linked and have no script or authentication',()=>{
 for(const html of [privacy,terms]){assert.match(html,/<!doctype html>/i);assert.match(html,/href="\/"/);assert.doesNotMatch(html,/<script|<form/i);}
 for(const path of ['/privacy.html','/terms.html'])assert.ok(layout.includes('href="'+path+'"'));
 assert.match(privacy,/Limited Use/);assert.match(privacy,/Revocation does not automatically delete/);assert.match(privacy,/not an automatic deletion deadline/);
});
test('production build copies public documents unchanged',()=>{
 if(!existsSync(new URL('../dist/privacy.html',import.meta.url)))return;
 for(const name of ['privacy.html','terms.html'])assert.equal(readFileSync(new URL('../dist/'+name,import.meta.url),'utf8'),readFileSync(new URL('../public/'+name,import.meta.url),'utf8'));
});
