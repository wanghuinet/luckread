"""Strict pointer token validation cases."""
import importlib.util
import pathlib
import unittest
ROOT = pathlib.Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("probe", ROOT / "scripts" / "dto-openapi-pointer-closure-probe.py")
probe = importlib.util.module_from_spec(SPEC); SPEC.loader.exec_module(probe)
class StrictTokenTests(unittest.TestCase):
 def test_invalid_escape_rejected(self):
  with self.assertRaises(ValueError): probe.pointer({"a~2b": 1}, "#/a~2b")
 def test_array_dash_rejected(self):
  with self.assertRaises(ValueError): probe.pointer({"a": ["x"]}, "#/a/-")
 def test_array_non_numeric_rejected(self):
  with self.assertRaises(ValueError): probe.pointer({"a": ["x"]}, "#/a/foo")
if __name__ == "__main__": unittest.main()
