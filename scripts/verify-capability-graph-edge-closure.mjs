#!/usr/bin/env node
/**
 * Read-only Capability Graph edge closure check.
 * Does not infer implementation/runtime evidence or modify registries.
 */
import fs from 'node:fs';
const inventoryPath='contracts/alignment/feature-inventory.v1.json';
const graphPath='contracts/capability/capability-contract-graph.v1.json';
const inventory=JSON.parse(fs.readFileSync(inventoryPath,'utf8'));
const graph=JSON.parse(fs.readFileSync(graphPath,'utf8'));
const features=inventory.features??inventory.records??[];
const records=graph.features??[];
const expected=features.map(x=>x.featureId).filter(Boolean);
const ids=records.map(x=>x.featureId).filter(Boolean);
const findings=[];
const duplicate=(arr)=>[...new Set(arr.filter((x,i)=>arr.indexOf(x)!==i))];
for(const id of duplicate(expected)) findings.push({code:'INV_DUPLICATE',featureId:id});
for(const id of duplicate(ids)) findings.push({code:'GRAPH_DUPLICATE',featureId:id});
for(const id of expected) if(!ids.includes(id)) findings.push({code:'GRAPH_MISSING',featureId:id});
for(const id of ids) if(!expected.includes(id)) findings.push({code:'GRAPH_EXTRA',featureId:id});
const refFields=['apiOperationIds','domainEntityIds','persistenceMappingIds','permissionIds','scopeIds','eventIds','queueJobIds','dependencies','evidenceIds'];
for(const rec of records){
 if(!rec||typeof rec!=='object'||!rec.featureId) {findings.push({code:'MALFORMED_RECORD'});continue;}
 for(const field of refFields){
  if(rec[field]!==undefined&&!Array.isArray(rec[field])) findings.push({code:'REF_FIELD_NOT_ARRAY',featureId:rec.featureId,field});
  if(Array.isArray(rec[field])&&duplicate(rec[field]).length) findings.push({code:'DUPLICATE_REF',featureId:rec.featureId,field,refs:duplicate(rec[field])});
 }
 for(const field of ['apiOperationIds','domainEntityIds','persistenceMappingIds','permissionIds','scopeIds','eventIds','queueJobIds','dependencies','evidenceIds']){
  if(!Array.isArray(rec[field])) findings.push({code:'EDGE_SET_UNDECLARED',featureId:rec.featureId,field});
 }
 if(rec.stateMachineId===undefined) findings.push({code:'EDGE_SET_UNDECLARED',featureId:rec.featureId,field:'stateMachineId'});
 if(rec.cachePolicyId===undefined) findings.push({code:'EDGE_SET_UNDECLARED',featureId:rec.featureId,field:'cachePolicyId'});
}
const report={contractVersion:'1.0',readOnly:true,inventoryFeatureCount:expected.length,graphFeatureCount:records.length,findingsCount:findings.length,status:findings.length?'NOT_GREEN':'PASS',findings};
console.log(JSON.stringify(report,null,2));
if(findings.length)process.exitCode=1;
