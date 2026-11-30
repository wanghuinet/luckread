#!/usr/bin/env python3
"""Regression tests for reconciliation helper edge cases."""
import importlib.util,pathlib
p=pathlib.Path(__file__).resolve().parent/"reconcile-dto-openapi-fields.py"
sp=importlib.util.spec_from_file_location("probe",p);m=importlib.util.module_from_spec(sp);sp.loader.exec_module(m)
doc={"components":{"schemas":{"A":{"type":"object","properties":{"a":{"type":"string"},"nested":{"type":"object","properties":{"deep":{"type":"boolean"}}}}},"B":{"$ref":"#/components/schemas/A","properties":{"b":{"type":"integer"}}}}}}
names,issues=m.fs(doc,doc["components"]["schemas"]["B"])
assert {"a","nested","deep","b"}<=names,names
assert m.root_fields(doc,doc["components"]["schemas"]["B"])=={"a","nested","b"}
mix={"allOf":[{"$ref":"#/components/schemas/A"},{"type":"object","properties":{"c":{"type":"number"}}}]}
names,issues=m.fs(doc,mix);assert "c" in names and "deep" in names,names
print("PASS helper regression checks")
