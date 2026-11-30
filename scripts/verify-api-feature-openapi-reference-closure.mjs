#!/usr/bin/env node
/**
 * Read-only API Inventory / Feature ID / OpenAPI / schema-ref reconciliation.
 * YAML parsing is deliberately limited to extracting explicit operationId tokens;
 * no semantic schema equivalence or runtime claim is made.
 */
import fs from 'node:fs'; import path from 'node:path';
const root=process.cwd(), inventoryPath='contracts/api/api-inventory.v1.json', openapiPath='contracts/openapi/v1/openapi.yaml', featurePath='contracts/alignment/feature-inventory.v1.json';
const findings=[];
const read=(p)=>{try{return fs.readFileSync(p,'utf8')}catch(e){findings.push({code:'FILE_MISSING',path:p});return null}};
let inventory,featureInv;
try{inventory=JSON.parse(read(inventoryPath)??'{}')}catch(e){findings.push({code:'INVALID_JSON',path:inventoryPath,error:e.message});inventory={}}
try{featureInv=JSON.parse(read(featurePath)??'{}')}catch(e){findings.push({code:'INVALID_JSON',path:featurePath,error:e.message});featureInv={}}
const yaml=read(openapiPath)??'';
const opIds=new Set([...yaml.matchAll(/operationId:\s*([A-Za-z0-9_-]+)/g)].map(m=>m[1]));
const featureIds=new Set((featureInv.features??[]).map(f=>f.featureId));
const apiMap=inventory.operation_feature_map??{};
for(const [opId,rec] of Object.entries(apiMap)){
 if(!opIds.has(opId))findings.push({code:'OPERATION_ID_NOT_IN_OPENAPI',operationId:opId});
 for(const fid of rec.feature_ids??[])if(!featureIds.has(fid))findings.push({code:'FEATURE_ID_UNKNOWN',operationId:opId,featureId:fid});
 if(!Array.isArray(rec.feature_ids)||!rec.feature_ids.length)findings.push({code:'FEATURE_IDS_EMPTY',operationId:opId});
 const ref=rec.schema_ref;
 if(typeof ref==='string'&&ref.trim()){
  const file=ref.split('#')[0];if(!fs.existsSync(path.resolve(root,file)))findings.push({code:'SCHEMA_REF_FILE_MISSING',operationId:opId,ref});
 }else findings.push({code:'SCHEMA_REF_EMPTY',operationId:opId});
}
for(const [opId,rec] of Object.entries(inventory.operation_overrides??{})){
 if(!opIds.has(opId))findings.push({code:'OVERRIDE_OPERATION_ID_NOT_IN_OPENAPI',operationId:opId});
 if(rec.schema_ref&&!fs.existsSync(path.resolve(root,rec.schema_ref.split('#')[0])))findings.push({code:'OVERRIDE_SCHEMA_REF_FILE_MISSING',operationId:opId,ref:rec.schema_ref});
 for(const ref of rec.source_refs??[])if(ref.startsWith('contracts/')&&!fs.existsSync(path.resolve(root,ref)))findings.push({code:'OVERRIDE_SOURCE_REF_MISSING',operationId:opId,ref});
}
const report={readOnly:true,inventoryOperationMapCount:Object.keys(apiMap).length,openApiOperationIdCount:opIds.size,featureCount:featureIds.size,findingsCount:findings.length,status:findings.length?'NOT_GREEN':'PASS',limitations:['No full YAML parser','No schema semantic comparison','No DTO-to-entity-field or runtime integration check'],findings};
console.log(JSON.stringify(report,null,2));if(findings.length)process.exitCode=1;
