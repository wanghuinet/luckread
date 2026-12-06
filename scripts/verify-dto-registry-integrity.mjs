#!/usr/bin/env node
// Read-only DTO registry consistency check. No schema field inference or status promotion.
import fs from 'node:fs'; import path from 'node:path';
const root=process.cwd(), dtoDir=path.join(root,'contracts/dto');
const featurePath=path.join(root,'contracts/alignment/feature-inventory.v1.json');
const openapiPath=path.join(root,'contracts/openapi/v1/openapi.yaml');
const findings=[];
const features=JSON.parse(fs.readFileSync(featurePath,'utf8'));
const featureIds=new Set((features.features??[]).map(f=>f.featureId));
const operationIds=new Set((fs.readFileSync(openapiPath,'utf8').match(/operationId:\s*[A-Za-z0-9_-]+/g)||[]).map(s=>s.split(':')[1].trim()));
function files(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(path.join(dir,e.name)):[path.join(dir,e.name)]).filter(p=>p.endsWith('.json'))}
const dtoFiles=files(dtoDir);const dtoIdOwners=new Map();let records=0;let skippedProposals=[];
for(const file of dtoFiles){let data;try{data=JSON.parse(fs.readFileSync(file,'utf8'))}catch(e){findings.push({code:'DTO_JSON_INVALID',file:path.relative(root,file),error:e.message});continue}
 // Proposals that explicitly declare they are not OpenAPI-bound are tracked,
 // but must not be validated as canonical DTO-to-operation registrations.
 // Once admitted, the contract status changes and normal validation applies.
 if(data.status==='PROPOSED_NOT_OPENAPI_BOUND'){skippedProposals.push(path.relative(root,file));continue}
 for(const rec of data.records??[]){records++;const op=rec.operationId;if(op&&!operationIds.has(op))findings.push({code:'DTO_OPERATION_UNKNOWN',file:path.relative(root,file),operationId:op});
 if(rec.featureId&&!featureIds.has(rec.featureId))findings.push({code:'DTO_FEATURE_UNKNOWN',file:path.relative(root,file),featureId:rec.featureId});
 // dtoId declares a definition. requestDtoId/responseDtoId are reusable
 // bindings and may legitimately recur. Inline OpenAPI schema references are
 // authoritative until a reusable DTO definition is explicitly promoted.
 if(typeof rec.dtoId==='string'&&rec.dtoId.trim()){const owners=dtoIdOwners.get(rec.dtoId)??[];owners.push(path.relative(root,file));dtoIdOwners.set(rec.dtoId,owners)}
 for(const key of ['schemaRef','requestSchemaRef','responseSchemaRef','openApiSchemaRef']){const ref=rec[key];if(typeof ref==='string'&&ref.startsWith('contracts/')){const p=ref.split('#')[0];if(!fs.existsSync(path.resolve(root,p)))findings.push({code:'DTO_SCHEMA_FILE_MISSING',file:path.relative(root,file),ref})}}
 }
}
const declaredDtoIds=new Set(dtoIdOwners.keys());
for(const [id,owners] of dtoIdOwners)if(new Set(owners).size>1)findings.push({code:'DTO_ID_DUPLICATE_DEFINITION',dtoId:id,files:[...new Set(owners)]});
console.log(JSON.stringify({status:findings.length?'NOT_GREEN':'PASS',readOnly:true,dtoFiles:dtoFiles.map(p=>path.relative(root,p)),recordCount:records,uniqueDtoIds:dtoIdOwners.size,skippedProposals,findingsCount:findings.length,limitations:['No YAML parsing of schema pointer targets','No JSON Schema field-level comparison','No request/response semantics, DTO-to-entity, persistence, runtime or evidence validation','Only dtoId fields are counted as definitions; requestDtoId/responseDtoId are reusable bindings and may recur','Inline OpenAPI schema bindings are not required to have a promoted reusable DTO definition','Registry declarations are detected, not treated as implementation evidence'],findings},null,2));
if(findings.length)process.exitCode=1;
