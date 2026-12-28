import json
import sys

import pyarrow.parquet as parquet

if len(sys.argv) != 2:
    raise SystemExit("usage: read-massive-parquet.py <parquet-file>")

table = parquet.read_table(sys.argv[1], columns=["utt"])
rows = [
    value.strip()
    for value in table.column("utt").to_pylist()
    if isinstance(value, str) and value.strip()
]
if not rows:
    raise SystemExit("MASSIVE parquet file contains no non-empty utt values")

print(json.dumps(rows, ensure_ascii=False))
