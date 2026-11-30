"""Unit tests for DTO/OpenAPI JSON Pointer probe helper. Run: python -m unittest scripts/test_dto_openapi_pointer_probe.py"""
import importlib.util
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("probe", ROOT / "scripts" / "dto-openapi-pointer-closure-probe.py")
probe = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(probe)

class PointerTests(unittest.TestCase):
    def test_rfc6901_slash_and_tilde_tokens(self):
        doc = {"a/b": {"x~y": "ok"}}
        self.assertEqual(probe.pointer(doc, "#/a~1b/x~0y"), "ok")

    def test_array_index(self):
        self.assertEqual(probe.pointer({"items": ["a", "b"]}, "#/items/1"), "b")

    def test_missing_key_fails(self):
        with self.assertRaises((KeyError, IndexError, ValueError)):
            probe.pointer({"x": {}}, "#/x/missing")

    def test_invalid_prefix_fails_closed(self):
        with self.assertRaises(ValueError):
            probe.pointer({"x": 1}, "x")

    def test_duplicate_yaml_mapping_key_rejected(self):
        import yaml
        with self.assertRaises(ValueError):
            yaml.load("a: 1\\na: 2\\n", Loader=probe.UniqueLoader)

if __name__ == "__main__":
    unittest.main()
