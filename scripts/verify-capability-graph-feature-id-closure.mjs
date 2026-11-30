#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
const root=process.cwd()
const inventoryPath='contracts/alignment/feature-inventory.v1.json'
const graphPath='contracts/capability/capability-contract-graph.v1.json'
const read=p=>JSON.parse(fs.readFileSync(path.join(root,p),'utf8'))
const inventory=read(inventoryPath),graph=read(graphPath)
const expected=(inventory.features??[]).map(x=>x.featureId)
const actual=(graph.features??[]).map(x=>x.featureId)
const dupes=a=>a.filter((v,i)=>a.indexOf(v)!==i)
const missing=expected.filter(id=>!actual.includes(id))
const extra=actual.filter(id=>!expected.includes(id))
const duplicates=[...dupes(expected),...dupes(actual)]
const nameDrift=[]
const expectedNames=new Map((inventory.features??[]).map(x=>[x.featureId,x.name]))
for(const f of graph.features??[])if(expectedNames.has(f.featureId)&&expectedNames.get(f.featureId)!==f.name)nameDrift.push({featureId:f.featureId,expected:expectedNames.get(f.featureId),actual:f.name})
const report={status:'NOT_GREEN',inventoryCount:expected.length,graphCount:actual.length,missing,extra,duplicates,nameDrift,graphStatus:graph.status,registryStatus:graph.status}
console.log(JSON.stringify(report,null,2))
if(missing.length||extra.length||duplicates.length||nameDrift.length)process.exitCode=1
