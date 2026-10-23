"""
Validate V2's exports against their schemas (V2 Phase 7 gate), with the
jsonschema package already in the local Python; nothing downloaded.

  - tests/fixtures/exports/pact-*.json against WBCSD PACT Technical
    Specifications 3.0.3, components.schemas.ProductFootprint, from the
    published OpenAPI file kept in tests/fixtures/standards/pact-openapi-3.0.3.yaml
    (OpenAPI 3.1, so JSON Schema 2020-12), formats checked;
  - tests/fixtures/exports/ghg-*.json against the GHG Protocol chapter 9 list
    as written down in tests/fixtures/standards/ghg-protocol-ch9.schema.json
    (the GHG Protocol publishes no schema; that file says so).

Writes tests/fixtures/exports/validation.json: per file, its SHA-256, the
schema, valid or not, and every error. The TypeScript tests check that the
exports the code makes today are these files, byte for byte.

  python -I scripts/oracle/validate_exports.py
"""
import glob
import importlib.metadata
import hashlib
import json
import os
import sys

import jsonschema
import yaml
from referencing import Registry, Resource

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
FIX = os.path.join(ROOT, "tests", "fixtures")

openapi = yaml.safe_load(open(os.path.join(FIX, "standards", "pact-openapi-3.0.3.yaml")))
pact_root = Resource.from_contents({"$schema": "https://json-schema.org/draft/2020-12/schema", **openapi})
registry = Registry().with_resource("urn:pact:openapi", pact_root)
pact_schema = {"$schema": "https://json-schema.org/draft/2020-12/schema", "$ref": "urn:pact:openapi#/components/schemas/ProductFootprint"}
ghg_schema = json.load(open(os.path.join(FIX, "standards", "ghg-protocol-ch9.schema.json")))

results = []
for path in sorted(glob.glob(os.path.join(FIX, "exports", "*.json"))):
    name = os.path.basename(path)
    if name == "validation.json":
        continue
    raw = open(path, "rb").read()
    doc = json.loads(raw)
    if name.startswith("pact-"):
        schema, label = pact_schema, "WBCSD PACT 3.0.3 ProductFootprint (published)"
        validator = jsonschema.Draft202012Validator(schema, registry=registry, format_checker=jsonschema.Draft202012Validator.FORMAT_CHECKER)
    elif name.startswith("ghg-"):
        schema, label = ghg_schema, "GHG Protocol chapter 9 required information (as written down by LCAPIX)"
        validator = jsonschema.Draft202012Validator(schema, format_checker=jsonschema.Draft202012Validator.FORMAT_CHECKER)
    else:
        continue
    errors = sorted(f"{'/'.join(str(p) for p in e.absolute_path)}: {e.message}" for e in validator.iter_errors(doc))
    results.append({"file": name, "sha256": hashlib.sha256(raw).hexdigest(), "schema": label, "valid": not errors, "errors": errors})

out = {"jsonschema": importlib.metadata.version("jsonschema"), "results": results}
json.dump(out, open(os.path.join(FIX, "exports", "validation.json"), "w"), indent=2)
open(os.path.join(FIX, "exports", "validation.json"), "a").write("\n")
print(json.dumps(out, indent=2))
sys.exit(0 if all(r["valid"] for r in results) else 1)
