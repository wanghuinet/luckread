#!/usr/bin/env node
// Read-only DTO registry consistency check. No schema field inference or status promotion.
import fs from 'node:fs'; import path from 'node:path';
const root=process.cwd(), dtoDir=path.join(root,'contracts/dto');
const featurePath=path.join(root,'contracts/alignment/feature-inventory.v1.json');
const openapiPath=path.join(root,'contracts/openapi/v1/openapi.yaml');
const findings=[], idUses=new Map();
const features=JSON.parse(fs.readFileSync(featurePath,'utf8'));
const featureIds=new Set((features.features??[]).map(f=>f.featureId));
const operationIds=new Set((fs.readFileSync(openapiPath,'utf8').match(/operationId:\s*[A-Za-z0-9_-]+/g)||[]).map(s=>s.split(':')[1].trim()));
function files(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(path.join(dir,e.name)):[path.join(dir,e.name)]).filter(p=>p.endsWith('.json'))}
const dtoFiles=files(dtoDir);let records=0;
for(const file of dtoFiles){let data;try{data=JSON.parse(fs.readFileSync(file,'utf8'))}catch(e){findings.push({code:'DTO_JSON_INVALID',file:path.relative(root,file),error:e.message});continue}
 for(const rec of data.records??[]){records++;const op=rec.operationId;if(op&&!operationIds.has(op))findings.push({code:'DTO_OPERATION_UNKNOWN',file:path.relative(root,file),operationId:op});
 if(rec.featureId&&!featureIds.has(rec.featureId))findings.push({code:'DTO_FEATURE_UNKNOWN',file:path.relative(root,file),featureId:rec.featureId});
 for(const key of ['dtoId','requestDtoId','responseDtoId']){const id=rec[key];if(typeof id==='string'&&id.trim()){const uses=idUses.get(id)??[];uses.push({file:path.relative(root,file),field:key,operationId:op??null});idUses.set(id,uses)}}
 for(const key of ['schemaRef','requestSchemaRef','responseSchemaRef','openApiSchemaRef']){const ref=rec[key];if(typeof ref==='string'&&ref.startsWith('contracts/')){const p=ref.split('#')[0];if(!fs.existsSync(path.resolve(root,p)))findings.push({code:'DTO_SCHEMA_FILE_MISSING',file:path.relative(root,file),ref})}}
 }
}
// DTO IDs in these registries are bindings/references, not proof of schema declarations.
// Reuse is reported informationally; it is not a duplicate declaration finding.
const reusedIds=[...idUses.entries()].filter(([,uses])=>new Set(uses.map(x=>x.file)).size>1).map(([dtoId,uses])=>({dtoId,uses}));
console.log(JSON.stringify({status:findings.length?'NOT_GREEN':'PASS',readOnly:true,dtoFiles:dtoFiles.map(p=>path.relative(root,p)),recordCount:records,uniqueDtoIds:idUses.size,findingsCount:findings.length,reusedDtoIdsAcrossFiles:reusedIds,limitations:['No YAML parsing of schema pointer targets','No JSON Schema field-level comparison','No request/response semantics, DTO-to-entity, persistence, runtime or evidence validation','ID reuse is not interpreted as a duplicate declaration without a canonical declaration registry'],findings},null,2));
if(findings.length)process.exitCode=1;
