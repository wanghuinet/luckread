#!/usr/bin/env python3
"""Read-only DTO registry vs OpenAPI field/reference reconciliation. Requires PyYAML."""
import json,pathlib,sys,re
try: import yaml
except Exception as e: print(json.dumps({"status":"BLOCKED","error":"PyYAML unavailable","detail":str(e)}));sys.exit(2)
ROOT=pathlib.Path(__file__).resolve().parents[1]
OPEN=ROOT/"contracts/openapi/v1/openapi.yaml"; REG=ROOT/"contracts/dto/auth-dto-records.v1.json"; BIND=ROOT/"contracts/dto/auth-dto-contract.v1.json"
class L(yaml.SafeLoader):pass
def mapping(loader,node,deep=False):
 out={}
 for k,v in loader.construct_pairs(node,deep=deep):
  if k in out:raise ValueError("duplicate key "+repr(k))
  out[k]=v
 return out
L.add_constructor(yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG,mapping)
def ptr(doc,ref):
 if not isinstance(ref,str) or not ref.startswith("#/"):raise ValueError("unsupported pointer")
 cur=doc
 for t in ref[2:].split("/"):
  if re.search(r"~(?![01])",t):raise ValueError("invalid escape")
  t=t.replace("~1","/").replace("~0","~")
  if isinstance(cur,list):
   if not t.isdigit() or t=="-":raise ValueError("bad array index")
   cur=cur[int(t)]
  else:cur=cur[t]
 return cur
def schema_fields(doc,schema,seen=None,depth=0):
 seen=set() if seen is None else seen
 if depth>24:return set(),["depth-limit"]
 if not isinstance(schema,dict):return set(),[]
 if "$ref" in schema:
  ref=schema["$ref"]
  if ref in seen:return set(),["cycle:"+ref]
  try:return schema_fields(doc,ptr(doc,ref),seen|{ref},depth+1)
  except Exception as e:return set(),["unresolved:"+ref+":"+str(e)]
 fields=set((schema.get("properties") or {}).keys()); blockers=[]
 for k in ("allOf","oneOf","anyOf"):
  for sub in schema.get(k,[]) or []:
   f,b=schema_fields(doc,sub,seen.copy(),depth+1);fields|=f;blockers+=b
 if "items" in schema:
  f,b=schema_fields(doc,schema["items"],seen.copy(),depth+1);fields|=f;blockers+=b
 return fields,blockers
def main():
 try:doc=yaml.load(OPEN.read_text(),Loader=L);reg=json.loads(REG.read_text());bindings=json.loads(BIND.read_text())
 except Exception as e:print(json.dumps({"status":"BLOCKED","loadError":str(e)}));sys.exit(2)
 findings=[];checked=0;ops={}
 for p,item in doc.get("paths",{}).items():
  for m,o in (item or {}).items():
   if m.lower() in {"get","post","put","patch","delete","options","head","trace"} and isinstance(o,dict) and o.get("operationId"):ops[o["operationId"]]=(p,m.lower(),o)
 bmap={}
 for b in bindings.get("records",[]):
  oid=b.get("operationId")
  if oid:
   if oid in bmap:findings.append({"code":"DUPLICATE_BINDING_OPERATION","operationId":oid})
   bmap[oid]=b
 for r in reg.get("records",[]):
  rid,oid,kind,ref=r.get("dtoId"),r.get("operationId"),r.get("kind"),r.get("schemaRef")
  if not oid or oid not in ops:findings.append({"code":"OPERATION_UNRESOLVED","dtoId":rid,"operationId":oid});continue
  if not ref:findings.append({"code":"DTO_SCHEMA_REF_MISSING","dtoId":rid});continue
  try:sc=ptr(doc,ref); fields,block=schema_fields(doc,sc);checked+=1
  except Exception as e:findings.append({"code":"DTO_POINTER_INVALID","dtoId":rid,"ref":ref,"error":str(e)});continue
  p,m,o=ops[oid]
  if kind=="request":
   canonical=(((o.get("requestBody") or {}).get("content") or {}).get("application/json") or {}).get("schema")
   b_ref=(bmap.get(oid) or {}).get("requestSchemaRef")
  else:
   # Match DTO response refs by exact ref-derived status key; response ref may be a variant.
   parts=ref.split("/")
   status=parts[5] if len(parts)>5 and parts[4]=="responses" else None
   canonical=((o.get("responses") or {}).get(status) or {}).get("content",{}).get("application/json",{}).get("schema") if status else None
   b=bmap.get(oid) or {};b_ref=b.get("responseSchemaRef")
   if not b_ref:
    for v in b.get("responseVariants",[]) or []:
     if v.get("responseSchemaRef")==ref:b_ref=ref
  if canonical is None:findings.append({"code":"ROLE_SCHEMA_ABSENT_ON_OPERATION","dtoId":rid,"kind":kind,"operationId":oid})
  if b_ref and b_ref!=ref:findings.append({"code":"BINDING_REF_MISMATCH","dtoId":rid,"bindingRef":b_ref,"registryRef":ref})
  if kind=="response" and b_ref and b_ref!=ref:pass
  findings.extend({"code":"SCHEMA_TRAVERSAL_BLOCKED","dtoId":rid,"detail":x} for x in block)
  if kind=="request" and bmap.get(oid) and isinstance(bmap[oid].get("wireSemantics",{}).get("requestFields"),list):
   semantic=set(bmap[oid]["wireSemantics"]["requestFields"])
   if semantic!=fields:findings.append({"code":"WIRE_REQUEST_FIELDS_DIFFER","dtoId":rid,"schemaFields":sorted(fields),"wireFields":sorted(semantic)})
 report={"status":"NOT_GREEN" if findings else "STRUCTURAL_ONLY","readOnly":True,"operations":len(ops),"registryRecords":len(reg.get("records",[])),"schemaRecordsChecked":checked,"findingCount":len(findings),"findings":findings,"limitations":["Only JSON application schemas inspected","Response variants binding comparison is conservative and not exhaustive","Field union across composition does not prove branch semantics","No entity, persistence, runtime, auth/security or test evidence"]}
 print(json.dumps(report,indent=2,ensure_ascii=False))
 if findings:sys.exit(1)
if __name__=="__main__":main()
