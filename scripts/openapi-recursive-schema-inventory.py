#!/usr/bin/env python3
"""Read-only recursive OpenAPI schema summary helper; deliberately reports composition as unresolved."""
import json, pathlib, sys
try:
 import yaml
except Exception as exc:
 print(json.dumps({"status":"BLOCKED","reason":"PyYAML unavailable","error":str(exc)}));sys.exit(2)
ROOT=pathlib.Path(__file__).resolve().parents[1]
DOC=ROOT/"contracts/openapi/v1/openapi.yaml"
class UniqueLoader(yaml.SafeLoader): pass
def mapping(loader,node,deep=False):
 pairs=loader.construct_pairs(node,deep=deep);out={}
 for k,v in pairs:
  if k in out: raise ValueError("duplicate YAML key "+repr(k))
  out[k]=v
 return out
UniqueLoader.add_constructor(yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG,mapping)
def pointer(doc,ref):
 if not isinstance(ref,str) or not ref.startswith("#/"): raise ValueError("only local refs supported")
 cur=doc
 for raw in ref[2:].split("/"):
  if "~" in raw and __import__("re").search(r"~(?![01])",raw): raise ValueError("invalid pointer escape")
  token=raw.replace("~1","/").replace("~0","~")
  if isinstance(cur,list):
   if token=="-" or not token.isdigit(): raise ValueError("invalid array token")
   cur=cur[int(token)]
  elif isinstance(cur,dict): cur=cur[token]
  else: raise KeyError(token)
 return cur
def expand(doc,schema,seen=None,depth=0):
 seen=set() if seen is None else seen
 if depth>20:return {"blocked":"max depth"}
 if not isinstance(schema,dict): return {"shape":type(schema).__name__}
 ref=schema.get("$ref")
 if ref:
  if ref in seen:return {"cycle":ref}
  seen.add(ref)
  try:return expand(doc,pointer(doc,ref),seen,depth+1)
  except Exception as e:return {"unresolvedRef":ref,"error":str(e)}
 properties=schema.get("properties") or {}
 fields={}
 for name,val in properties.items():
  fields[name]=expand(doc,val,seen.copy(),depth+1)
 composition={}
 for key in ("allOf","oneOf","anyOf"):
  if key in schema:
   composition[key]=[expand(doc,x,seen.copy(),depth+1) for x in schema[key]]
 if "items" in schema:composition["items"]=expand(doc,schema["items"],seen.copy(),depth+1)
 return {"type":schema.get("type"),"required":sorted(schema.get("required") or []),"properties":fields,"composition":composition,"enum":schema.get("enum"),"nullable":schema.get("nullable"),"additionalProperties":schema.get("additionalProperties")}
def main():
 try: doc=yaml.load(DOC.read_text(encoding="utf8"),Loader=UniqueLoader)
 except Exception as e: print(json.dumps({"status":"BLOCKED","loadError":str(e)}));sys.exit(2)
 results=[];errors=0
 for path,item in (doc.get("paths") or {}).items():
  if not isinstance(item,dict):continue
  for method,op in item.items():
   if method.lower() not in {"get","post","put","patch","delete","options","head","trace"} or not isinstance(op,dict):continue
   oid=op.get("operationId")
   req=(((op.get("requestBody") or {}).get("content") or {}).get("application/json") or {}).get("schema")
   responses={}
   for code,resp in (op.get("responses") or {}).items():
    schema=((resp.get("content") or {}).get("application/json") or {}).get("schema")
    if schema is not None:
     responses[str(code)]=expand(doc,schema)
   results.append({"path":path,"method":method.lower(),"operationId":oid,"request":expand(doc,req) if req else None,"responses":responses})
 print(json.dumps({"status":"STRUCTURAL_ONLY","operationCount":len(results),"operations":results,"limitations":["No DTO registry bindings compared","No wire-semantic inference or runtime verification","Schema expansion preserves composition as alternatives; no validator execution"]},indent=2,ensure_ascii=False))
if __name__=="__main__":main()
