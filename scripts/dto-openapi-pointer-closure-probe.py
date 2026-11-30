#!/usr/bin/env python3
"""Read-only DTO/OpenAPI JSON Pointer closure probe. Requires PyYAML; never promotes implementation status."""
import json, pathlib, sys
try:
 import yaml
except Exception as exc:
 print(json.dumps({"status":"BLOCKED","reason":"PyYAML unavailable","error":str(exc)},indent=2));sys.exit(2)
ROOT=pathlib.Path(__file__).resolve().parents[1]
OPENAPI=ROOT/"contracts/openapi/v1/openapi.yaml"
REGISTRY=ROOT/"contracts/dto/auth-dto-records.v1.json"
BINDINGS=ROOT/"contracts/dto/auth-dto-contract.v1.json"
class UniqueLoader(yaml.SafeLoader): pass
def construct_mapping(loader,node,deep=False):
 pairs=loader.construct_pairs(node,deep=deep); out={}
 for k,v in pairs:
  if k in out: raise ValueError(f"duplicate YAML key: {k!r}")
  out[k]=v
 return out
UniqueLoader.add_constructor(yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG,construct_mapping)
def pointer(doc,ref):
 if not isinstance(ref,str) or not ref.startswith("#/"): raise ValueError("only local JSON Pointer refs beginning #/ supported")
 cur=doc
 for raw in ref[2:].split("/"):
  if "~" in raw and __import__("re").search(r"~(?![01])", raw): raise ValueError(f"invalid RFC 6901 escape in token {raw!r}")
  token=raw.replace("~1","/").replace("~0","~")
  if isinstance(cur,list):
   if token == "-" or not token.isdigit(): raise ValueError(f"invalid array index token {token!r}")
   cur=cur[int(token)]
  elif isinstance(cur,dict): cur=cur[token]
  else: raise KeyError(f"cannot traverse token {token!r}")
 return cur
def walk_ops(doc):
 out={}
 for path,item in (doc.get("paths") or {}).items():
  if not isinstance(item,dict): continue
  for method,op in item.items():
   if method.lower() in {"get","post","put","patch","delete","options","head","trace"} and isinstance(op,dict) and op.get("operationId"):
    out[op["operationId"]]=(path,method.lower(),op)
 return out
def field_summary(schema):
 if not isinstance(schema,dict): return {"schemaType":type(schema).__name__}
 return {"properties":sorted((schema.get("properties") or {}).keys()),"required":sorted(schema.get("required") or []),"type":schema.get("type"),"nullable":schema.get("nullable"),"enum":schema.get("enum")}
def main():
 findings=[]; resolved=[]
 try:
  doc=yaml.load(OPENAPI.read_text(encoding="utf8"),Loader=UniqueLoader)
  dto=json.loads(REGISTRY.read_text(encoding="utf8")); binding=json.loads(BINDINGS.read_text(encoding="utf8"))
 except Exception as e:
  print(json.dumps({"status":"BLOCKED","loadError":str(e)},indent=2));sys.exit(2)
 ops=walk_ops(doc)
 for rec in dto.get("records",[]):
  rid=rec.get("dtoId"); opid=rec.get("operationId"); ref=rec.get("schemaRef")
  if not ref: findings.append({"code":"SCHEMA_REF_MISSING","dtoId":rid});continue
  if opid not in ops: findings.append({"code":"OPERATION_ID_UNRESOLVED","dtoId":rid,"operationId":opid});continue
  try:
   schema=pointer(doc,ref); summary=field_summary(schema)
   resolved.append({"dtoId":rid,"operationId":opid,"schemaRef":ref,"schemaSummary":summary})
  except Exception as e: findings.append({"code":"JSON_POINTER_RESOLUTION_FAILED","dtoId":rid,"operationId":opid,"ref":ref,"error":str(e)})
 binding_records=binding.get("records",[])
 binding_by_op={r.get("operationId"):r for r in binding_records if r.get("operationId")}
 for r in dto.get("records",[]):
  if r.get("operationId") and r.get("operationId") not in binding_by_op:
   findings.append({"code":"DTO_RECORD_BINDING_OPERATION_ABSENT","dtoId":r.get("dtoId"),"operationId":r.get("operationId")})
 report={"status":"NOT_GREEN" if findings else "PASS","readOnly":True,"openapiOperationCount":len(ops),"dtoRecordCount":len(dto.get("records",[])),"resolvedPointerCount":len(resolved),"findingCount":len(findings),"findings":findings,"resolved":resolved,"limitations":["Top-level schema summaries only; nested properties and composition keywords are not expanded","No request/response role or HTTP status semantic reconciliation","No entity-field, persistence, worker, runtime or test-evidence closure","PASS means pointer/operation structural checks only, not implementation completeness"]}
 print(json.dumps(report,indent=2,ensure_ascii=False))
 if findings: sys.exit(1)
if __name__=="__main__":main()
