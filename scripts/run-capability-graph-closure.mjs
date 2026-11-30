#!/usr/bin/env node
/**
 * Safe read-only validation orchestration. Never generates/rewrites canonical data.
 * Missing validators are recorded as BLOCKED; execution failures remain FAIL.
 */
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
const candidates=[
 ['feature-id-closure','scripts/verify-capability-graph-feature-id-closure.mjs'],
 ['graph-edge-closure','scripts/verify-capability-graph-edge-closure.mjs'],
 ['capability-graph-check','scripts/capability-contract-graph-check.mjs'],
 ['contract-ci','scripts/contract-ci.mjs'],
 ['mapping-closure-metrics','scripts/mapping-closure-metrics.mjs'],
];
const checks=[];
for(const [name,file] of candidates){
 if(!fs.existsSync(file)){checks.push({name,file,status:'BLOCKED_MISSING_VALIDATOR'});continue;}
 const run=spawnSync(process.execPath,[file],{encoding:'utf8',timeout:180000});
 checks.push({name,file,status:run.error?'ERROR':run.status===0?'PASS':'FAIL',exitCode:run.status,stdout:run.stdout??'',stderr:run.stderr??'',error:run.error?.message});
}
const report={version:'1.0',readOnly:true,generatedAt:null,checks,overall:checks.every(x=>x.status==='PASS')?'GREEN':'NOT_GREEN'};
console.log(JSON.stringify(report,null,2));
if(report.overall!=='GREEN')process.exitCode=1;
