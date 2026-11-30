#!/usr/bin/env node
/**
 * Non-inferential capability graph skeleton projection from the generated Feature
 * inventory and active Blueprint headings. Downstream edge refs are deliberately
 * empty until reconciled. Placeholder owner/exposure/hierarchy values are
 * visibly marked; this output must remain NOT_GREEN.
 */
import fs from 'node:fs'
import path from 'node:path'

const root=process.cwd()
const featurePath='contracts/alignment/feature-inventory.v1.json'
const outputPath='contracts/capability/capability-contract-graph.v1.json'
const blueprint='docs/00-LUCKREAD-ULTIMATE-FEATURE-BLUEPRINT-v2.0.md'
const features=JSON.parse(fs.readFileSync(path.join(root,featurePath),'utf8')).features
const lines=fs.readFileSync(path.join(root,blueprint),'utf8').split(/\r?\n/)
const sections=[]
let section='BLUEPRINT_SECTION_UNRESOLVED'
for(const line of lines){
 const m=line.match(/^###\s+(.+)$/)
 if(m) section=m[1].trim()
 sections.push(section)
}
const sourceById=new Map()
lines.forEach((line,i)=>{
 const m=line.match(/^\s*[-*]\s+([A-Z][A-Z0-9-]+-\d{3,})\s+(.+?)\s*$/)
 if(m)sourceById.set(m[1],{name:m[2].trim(),section:sections[i],line:i+1})
})
const records=features.map(f=>{
 const source=sourceById.get(f.featureId)
 if(!source) throw new Error('FEATURE_NOT_FOUND_IN_ACTIVE_BLUEPRINT: '+f.featureId)
 if(source.name.replace(/[`*_]+/g,'').trim()!==f.name.replace(/[`*_]+/g,'').trim()) throw new Error('FEATURE_NAME_DRIFT: '+f.featureId)
 return {
  featureId:f.featureId,
  hierarchy:{l1:'BLUEPRINT_GROUP_UNRESOLVED',l2:source.section,l3:'NOT_SPECIFIED_IN_BLUEPRINT',l4:source.name},
  name:f.name,
  description:'',
  owner:'OWNER_RECONCILIATION_REQUIRED',
  businessObject:'',
  status:'PROPOSED',
  exposure:'INTERNAL',
  apiOperationIds:[],
  domainEntityIds:[],
  persistenceMappingIds:[],
  permissionIds:[],
  scopeIds:[],
  stateMachineId:null,
  eventIds:[],
  queueJobIds:[],
  cachePolicyId:null,
  dependencies:[],
  evidenceIds:[]
 }
})
if(new Set(records.map(x=>x.featureId)).size!==records.length)throw new Error('DUPLICATE_FEATURE_ID')
const out={contractVersion:'1.0',sourceOfTruth:blueprint,status:'NOT_GREEN',features:records}
fs.writeFileSync(path.join(root,outputPath),JSON.stringify(out,null,2)+'\n')
console.log('Capability graph skeleton projected:',records.length,'features; all downstream edges intentionally unresolved.')
