#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
const root=process.cwd();
const read=(p)=>JSON.parse(fs.readFileSync(path.join(root,p),'utf8'));
const catalog=read('contracts/entity/entity-catalog.v1.json');
const evidence=read('contracts/entity/entity-implementation-evidence.v1.json');
const fields=read('contracts/entity/entity-field-contract.v1.json');
const persistence=read('contracts/alignment/database-entity-persistence-inventory.v1.json');
const featurePersistence=read('contracts/capability/feature-entity-persistence-registry.v1.json');
const failures=[],warnings=[];
const ids=(rows,key='entityId')=>new Set((rows??[]).map(x=>x[key]));
const catalogIds=ids(catalog.records),evidenceIds=ids(evidence.records),fieldIds=ids(fields.records),persistenceIds=ids(persistence.records);
const duplicate=(rows,key,label)=>{const seen=new Set();for(const r of rows??[]){const v=r[key];if(seen.has(v))failures.push(`DUPLICATE_${label}: ${v}`);seen.add(v)}};
duplicate(catalog.records,'entityId','CATALOG_ENTITY');
duplicate(evidence.records,'entityId','EVIDENCE_ENTITY');
duplicate(fields.records,'entityId','FIELD_ENTITY');
duplicate(persistence.records,'entityId','PERSISTENCE_ENTITY');
for(const id of catalogIds) {
 if(!fieldIds.has(id)) failures.push(`MISSING_FIELD_CONTRACT: ${id}`);
 if(!persistenceIds.has(id)) warnings.push(`MISSING_PERSISTENCE_INVENTORY: ${id}`);
 if(!evidenceIds.has(id)) warnings.push(`MISSING_IMPLEMENTATION_EVIDENCE: ${id}`);
}
for(const id of evidenceIds) if(!catalogIds.has(id)) failures.push(`ORPHAN_IMPLEMENTATION_EVIDENCE: ${id}`);
for(const r of evidence.records??[]) {
 if(r.implementationStatus==='IMPLEMENTED' && !(r.implementationRefs??[]).length) failures.push(`IMPLEMENTED_WITHOUT_SOURCE_REFS: ${r.entityId}`);
 for(const ref of r.implementationRefs??[]) {
  if(/^https?:/.test(ref)) continue;
  if(ref && !fs.existsSync(path.join(root,ref))) warnings.push(`MISSING_IMPLEMENTATION_SOURCE_PATH: ${r.entityId}: ${ref}`);
 }
}
for(const id of fieldIds) if(!catalogIds.has(id)) failures.push(`ORPHAN_FIELD_CONTRACT: ${id}`);
for(const r of persistence.records??[]) {
 if(!catalogIds.has(r.entityId)) failures.push(`ORPHAN_PERSISTENCE_ENTITY: ${r.entityId}`);
 const adapter=String(r.adapter??'');
 if(/Cloudflare D1|native D1 binding|D1 logical binding|D1 database/i/i.test(adapter)) warnings.push(`LEGACY_D1_ADAPTER_LABEL: ${r.entityId}: ${adapter}`);
 for(const ref of [...(r.migrationRefs??[]),...(r.evidenceRefs??[]),...(r.implementationRef?[r.implementationRef]:[])]) {
  if(/^https?:/.test(ref)) continue;
  for(const item of String(ref).split(';').map(s=>s.trim()).filter(Boolean)) {
   if(item && !fs.existsSync(path.join(root,item))) warnings.push(`MISSING_REPOSITORY_EVIDENCE_PATH: ${r.entityId}: ${item}`);
  }
 }
}
for(const r of featurePersistence.records??[]) {
 for(const id of r.entityIds??[]) if(!catalogIds.has(id)) failures.push(`UNKNOWN_FEATURE_ENTITY: ${r.featureId}: ${id}`);
}
const unverifiedPersistenceCount=(persistence.records??[]).filter(r=>r.persistenceStatus!=='VERIFIED'&&r.persistenceStatus!=='NOT_APPLICABLE').length;
const blockedImplementationCount=(evidence.records??[]).filter(r=>r.implementationStatus==='BLOCKED').length;
const nonVerifiedEvidenceCount=(evidence.records??[]).filter(r=>r.status!=='VERIFIED').length;
const summary={
 gate:'ENTITY-PERSISTENCE-CROSS-INVENTORY',
 catalogCount:catalog.records?.length??0,
 fieldContractCount:fields.records?.length??0,
 implementationEvidenceCount:evidence.records?.length??0,
 persistenceInventoryCount:persistence.records?.length??0,
 featurePersistenceCount:featurePersistence.records?.length??0,
 verifiedCatalogEntities:(catalog.records??[]).filter(r=>r.status==='VERIFIED').map(r=>r.entityId),
 implementationEvidenceStatuses:Object.fromEntries([...new Set((evidence.records??[]).map(r=>r.implementationStatus))].map(s=>[s,(evidence.records??[]).filter(r=>r.implementationStatus===s).length])),
 legacyD1AdapterLabels:warnings.filter(x=>x.startsWith('LEGACY_D1_ADAPTER_LABEL')).length,
 missingEvidenceRows:warnings.filter(x=>x.startsWith('MISSING_IMPLEMENTATION_EVIDENCE')).length,
 missingPersistenceRows:warnings.filter(x=>x.startsWith('MISSING_PERSISTENCE_INVENTORY')).length,
 unverifiedPersistenceCount,
 blockedImplementationCount,
 nonVerifiedEvidenceCount,
 failures,warnings,
 status:failures.length?'BLOCKED':(warnings.length||unverifiedPersistenceCount>0||blockedImplementationCount>0)?'NOT_GREEN':'STRUCTURAL_ONLY'
};
console.log(JSON.stringify(summary,null,2));
if(failures.length) process.exitCode=1;
