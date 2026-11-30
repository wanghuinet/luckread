#!/usr/bin/env node
// OpenAPI schema reference and DTO-bound field projection validator (read-only).
import fs from 'node:fs';
const api='contracts/openapi/v1/openapi.yaml', dto='contracts/dto/auth-dto-contract.v1.json';
const findings=[{code:'YAML_POINTER_RESOLUTION_BLOCKED',message:'This checker does not resolve YAML JSON pointers; field comparison admission is blocked until YAML is parsed with an available declared dependency or converted through a trusted parser.'}];
for(const p of [api,dto])if(!fs.existsSync(p))findings.push({code:'FILE_MISSING',path:p});
const records=fs.existsSync(dto)?JSON.parse(fs.readFileSync(dto,'utf8')).records??[]:[];
const ids=new Set((fs.existsSync(api)?fs.readFileSync(api,'utf8').match(/operationId:\s*[A-Za-z0-9_-]+/g)||[]).map(x=>x.split(':')[1].trim()));
for(const rec of records){if(!ids.has(rec.operationId))findings.push({code:'OPERATION_MISSING',operationId:rec.operationId});for(const key of ['requestSchemaRef','responseSchemaRef'])if(rec[key]&&!rec[key].startsWith('#/'))findings.push({code:'SCHEMA_REF_NOT_POINTER',operationId:rec.operationId,key,ref:rec[key]});}
console.log(JSON.stringify({status:'BLOCKED',readOnly:true,recordsChecked:records.length,findings,reason:'Cannot claim field-level closure without authoritative YAML parser and pointer resolution.'},null,2));process.exitCode=1;
