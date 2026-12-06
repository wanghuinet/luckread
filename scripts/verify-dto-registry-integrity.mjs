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
const dtoFiles=files(dtoDir);const dtoIdOwners=new Map();const dtoIdReferences=[];let records=0;
for(const file of dtoFiles){let data;try{data=JSON.parse(fs.readFileSync(file,'utf8'))}catch(e){findings.push({code:'DTO_JSON_INVALID',file:path.relative(root,file),error:e.message});continue}
 for(const rec of data.records??[]){records++;const op=rec.operationId;if(op&&!operationIds.has(op))findings.push({code:'DTO_OPERATION_UNKNOWN',file:path.relative(root,file),operationId:op});
 if(rec.featureId&&!featureIds.has(rec.featureId))findings.push({code:'DTO_FEATURE_UNKNOWN',file:path.relative(root,file),featureId:rec.featureId});
 // dtoId declares a DTO definition. requestDtoId/responseDtoId are reusable
 // bindings and may legitimately recur across multiple operation records.
 if(typeof rec.dtoId==='string'&&rec.dtoId.trim()){const owners=dtoIdOwners.get(rec.dtoId)??[];owners.push(path.relative(root,file));dtoIdOwners.set(rec.dtoId,owners)}
 for(const id of [rec.requestDtoId,rec.responseDtoId,...(rec.responseVariants??[]).map(v=>v.responseDtoId),rec.wireSemantics?.responseDtoId])if(typeof id==='string'&&id.trim())dtoIdReferences.push({id,file:path.relative(root,file)});
 for(const key of ['schemaRef','requestSchemaRef','responseSchemaRef','openApiSchemaRef']){const ref=rec[key];if(typeof ref==='string'&&ref.startsWith('contracts/')){const p=ref.split('#')[0];if(!fs.existsSync(path.resolve(root,p)))findings.push({code:'DTO_SCHEMA_FILE_MISSING',file:path.relative(root,file),ref})}}
 }
}
const declaredDtoIds=new Set(dtoIdOwners.keys());
for(const [id,owners] of dtoIdOwners)if(new Set(owners).size>1)findings.push({code:'DTO_ID_DUPLICATE_DEFINITION',dtoId:id,files:[...new Set(owners)]});
for(const ref of dtoIdReferences)if(!declaredDtoIds.has(ref.id))findings.push({code:'DTO_REFERENCE_UNRESOLVED',dtoId:ref.id,file:ref.file});
console.log(JSON.stringify({status:findings.length?'NOT_GREEN':'PASS',readOnly:true,dtoFiles:dtoFiles.map(p=>path.relative(root,p)),recordCount:records,uniqueDtoIds:dtoIdOwners.size,findingsCount:findings.length,limitations:['No YAML parsing of schema pointer targets','No JSON Schema field-level comparison','No request/response semantics, DTO-to-entity, persistence, runtime or evidence validation','Registry declarations are detected, not treated as implementation evidence'],findings},null,2));
if(findings.length)process.exitCode=1;
