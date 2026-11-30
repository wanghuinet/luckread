#!/usr/bin/env python3
"""Structural DTO/OpenAPI ref and field-list reconciliation. Read-only; PyYAML required."""
import json,pathlib,sys,re
try:import yaml
except Exception as e:print(json.dumps({"status":"BLOCKED","error":str(e)}));sys.exit(2)
R=pathlib.Path(__file__).resolve().parents[1];O=R/"contracts/openapi/v1/openapi.yaml";D=R/"contracts/dto/auth-dto-records.v1.json";B=R/"contracts/dto/auth-dto-contract.v1.json"
class L(yaml.SafeLoader):pass
def mp(l,n,d=False):
 x={}
 for k,v in l.construct_pairs(n,deep=d):
  if k in x:raise ValueError("duplicate key "+repr(k))
  x[k]=v
 return x
L.add_constructor(yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG,mp)
def ptr(doc,s):
 if not isinstance(s,str) or not s.startswith("#/"):raise ValueError("unsupported pointer")
 x=doc
 for t in s[2:].split("/"):
  if re.search(r"~(?![01])",t):raise ValueError("invalid pointer escape")
  t=t.replace("~1","/").replace("~0","~")
  x=x[int(t)] if isinstance(x,list) and t.isdigit() else x[t]
 return x
def resolve_ref(doc,ref):
 if not isinstance(ref,str):raise ValueError("reference must be a string")
 if ref.startswith("#/"):return doc,ptr(doc,ref)
 file_part,sep,fragment=ref.partition("#")
 if not file_part:raise ValueError("unsupported external reference")
 target=(O.parent/pathlib.PurePosixPath(file_part))
 target=pathlib.Path(__import__("os").path.normpath(str(target)))
 root=R/"contracts"
 if not target.is_relative_to(root):raise ValueError("reference escapes contracts root")
 if not target.is_file():raise FileNotFoundError(str(target.relative_to(R)))
 raw=target.read_text(encoding="utf8")
 external=json.loads(raw) if target.suffix.lower()==".json" else yaml.load(raw,Loader=L)
 if fragment:return external,ptr(external,"#/"+fragment.lstrip("/"))
 return external,external
def fs(doc,s,seen=None):
 seen=set() if seen is None else seen
 if not isinstance(s,dict):return set(),[]
 z=set((s.get("properties") or {}).keys());issues=[]
 if "$ref" in s:
  r=s["$ref"]
  if r in seen:issues.append("cycle "+r)
  else:
   try:
    rd,rs=resolve_ref(doc,r);f,b=fs(rd,rs,seen|{r});z|=f;issues+=b
   except Exception as e:issues.append("unresolved "+r+" "+str(e))
 for sub in (s.get("properties") or {}).values():
  f,b=fs(doc,sub,seen.copy());z|=f;issues+=b
 for k in ("allOf","oneOf","anyOf"):
  for a in s.get(k,[]) or []:
   f,b=fs(doc,a,seen.copy());z|=f;issues+=b
 if "items" in s:
  f,b=fs(doc,s["items"],seen.copy());z|=f;issues+=b
 return z,issues
def root_fields(doc,s,seen=None):
 seen=set() if seen is None else seen
 if not isinstance(s,dict):return set()
 out=set((s.get("properties") or {}).keys())
 if "$ref" in s and s["$ref"] not in seen:
  try:
   rd,rs=resolve_ref(doc,s["$ref"]);out|=root_fields(rd,rs,seen|{s["$ref"]})
  except Exception:pass
 for k in ("allOf","oneOf","anyOf"):
  for sub in s.get(k,[]) or []:out|=root_fields(doc,sub,seen.copy())
 return out
def main():
 try:o=yaml.load(O.read_text(),Loader=L);d=json.loads(D.read_text());b=json.loads(B.read_text())
 except Exception as e:print(json.dumps({"status":"BLOCKED","loadError":str(e)}));sys.exit(2)
 ops={};find=[]
 for path,item in o.get("paths",{}).items():
  for method,op in (item or {}).items():
   if method.lower() in {"get","post","put","patch","delete","options","head","trace"} and isinstance(op,dict) and op.get("operationId"):ops[op["operationId"]]=(path,method.lower(),op)
 bm={}
 for x in b.get("records",[]):
  if x.get("operationId"):
   if x["operationId"] in bm:find.append({"code":"DUPLICATE_BINDING","operationId":x["operationId"]})
   bm[x["operationId"]]=x
 checked=0
 for x in d.get("records",[]):
  id,oid,kind,ref=x.get("dtoId"),x.get("operationId"),x.get("kind"),x.get("schemaRef")
  if oid not in ops:find.append({"code":"OPERATION_UNRESOLVED","dtoId":id,"operationId":oid});continue
  if not ref:find.append({"code":"REF_MISSING","dtoId":id});continue
  try:s=ptr(o,ref);fields,issues=fs(o,s);checked+=1
  except Exception as e:find.append({"code":"POINTER_INVALID","dtoId":id,"detail":str(e)});continue
  path,method,op=ops[oid]
  if kind=="request":schema=((op.get("requestBody") or {}).get("content") or {}).get("application/json",{}).get("schema");br=(bm.get(oid) or {}).get("requestSchemaRef")
  else:
   bits=ref.split("/");code=bits[5] if len(bits)>5 and bits[4]=="responses" else None
   schema=((op.get("responses") or {}).get(code) or {}).get("content",{}).get("application/json",{}).get("schema") if code else None
   binding=(bm.get(oid) or {})
   br=binding.get("responseSchemaRef")
   for v in binding.get("responseVariants",[]) or []:
    if v.get("responseDtoId")==id:
     br=v.get("responseSchemaRef")
     break
  if schema is None:find.append({"code":"ROLE_SCHEMA_MISSING","dtoId":id,"kind":kind})
  if br and br!=ref:find.append({"code":"BINDING_REF_MISMATCH","dtoId":id,"bindingRef":br,"registryRef":ref})
  find.extend({"code":"SCHEMA_BLOCKED","dtoId":id,"detail":i} for i in issues)
  sem=(bm.get(oid) or {}).get("wireSemantics",{})
  if kind=="request" and isinstance(sem.get("requestFields"),list) and sem["requestFields"] and set(sem["requestFields"])!=root_fields(o,s):find.append({"code":"WIRE_FIELD_LIST_MISMATCH","dtoId":id,"schemaRootFields":sorted(root_fields(o,s)),"wireFields":sorted(set(sem["requestFields"]))})
 result={"status":"NOT_GREEN" if find else "STRUCTURAL_ONLY","operationCount":len(ops),"registryRecordCount":len(d.get("records",[])),"checked":checked,"findingCount":len(find),"findings":find,"limitations":["Only JSON application schemas","Union of composition fields is non-semantic","No runtime/entity/persistence/security verification"]}
 print(json.dumps(result,indent=2,ensure_ascii=False))
 if find:sys.exit(1)
if __name__=="__main__":main()
