#!/usr/bin/env node
/**
 * Read-only canonical reference resolver for the Capability Graph.
 * Resolver inventories are intentionally explicit; it never guesses IDs.
 */
import fs from 'node:fs';
const graphFile='contracts/capability/capability-contract-graph.v1.json';
const graph=JSON.parse(fs.readFileSync(graphFile,'utf8'));
const refs={
 api:{file:'contracts/api/api-inventory.v1.json',keys:['operationId','id']},
 entity:{file:'contracts/entity/entity-catalog.v1.json',keys:['entityId']},
 persistence:{file:'contracts/capability/feature-entity-persistence-registry.v1.json',keys:['featureId']},
 permission:{file:'contracts/authz/permissions.json',keys:['name']},
 event:{file:'contracts/events/domain-completion.v1.json',keys:['name','eventId']},
};
const catalogs={}, missingCatalogs=[], findings=[], persistenceRecords=[];
for(const [kind,def] of Object.entries(refs)){
 try{
  const doc=JSON.parse(fs.readFileSync(def.file,'utf8'));
  const vals=[];
  const walk=(x)=>{if(Array.isArray(x)){x.forEach(walk);return;}if(x&&typeof x==='object'){for(const k of def.keys)if(typeof x[k]==='string')vals.push(x[k]);for(const v of Object.values(x))walk(v);}};
  walk(doc);catalogs[kind]=new Set(vals);if(kind==='persistence')persistenceRecords=doc.records??[];
 }catch(e){missingCatalogs.push({kind,file:def.file,error:e.message});catalogs[kind]=new Set();}
}
const mappingFile='contracts/alignment/cross-system-mapping.v1.json';
let mappingRecords=[];try{mappingRecords=JSON.parse(fs.readFileSync(mappingFile,'utf8')).records??[]}catch(e){findings.push({code:'MAPPING_READ_ERROR',detail:e.message});}
const mappingByFeature=new Map(mappingRecords.map(x=>[x.featureId,x]));
for(const f of graph.features??[]){
 const id=f.featureId;
 const mapping=mappingByFeature.get(id);
 if(!mapping)findings.push({code:'MAPPING_FEATURE_MISSING',featureId:id});
 else if(mapping.status!=='GREEN'&&mapping.status!=='VERIFIED') findings.push({code:'MAPPING_NOT_CLOSED',featureId:id,status:mapping.status});
 for(const [kind,field] of [['api','apiOperationIds'],['entity','domainEntityIds'],['permission','permissionIds'],['event','eventIds']]){
  for(const ref of f[field]??[])if(!catalogs[kind].has(ref))findings.push({code:'REFERENCE_UNRESOLVED',featureId:id,kind,ref});
 }
 // Registry for feature-to-entity/persistence associations: only validate explicit featureId/entityIds entries.
 const reg=catalogs.persistence; 
 for(const ref of f.persistenceMappingIds??[])if(!reg.has(ref))findings.push({code:'REFERENCE_UNRESOLVED',featureId:id,kind:'persistence',ref});
}
const report={version:'1.0',readOnly:true,graphFeatureCount:(graph.features??[]).length,catalogs:Object.fromEntries(Object.entries(catalogs).map(([k,v])=>[k,v.size])),missingCatalogs,findingsCount:findings.length,status:missingCatalogs.length||findings.length?'NOT_GREEN':'PASS',findings};
console.log(JSON.stringify(report,null,2));if(report.status!=='PASS')process.exitCode=1;
