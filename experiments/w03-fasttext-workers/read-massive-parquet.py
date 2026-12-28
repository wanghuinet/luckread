import json
import sys

import pyarrow.parquet as parquet

if len(sys.argv) != 4:
    raise SystemExit("usage: read-massive-parquet.py <parquet-file> <locale-codes-csv> <sample-count>")

file_path, locale_codes, sample_count_text = sys.argv[1:]
locales = [value for value in locale_codes.split(",") if value]
sample_count = int(sample_count_text)
table = parquet.read_table(file_path, columns=["locale", "utt"])
groups = {locale: [] for locale in locales}

for locale, utterance in zip(table.column("locale").to_pylist(), table.column("utt").to_pylist()):
    if locale in groups and isinstance(utterance, str) and utterance.strip():
        groups[locale].append(utterance.strip())

result = {}
for locale, rows in groups.items():
    if len(rows) < sample_count:
        raise SystemExit(f"MASSIVE {locale} only provided {len(rows)} utterances; expected at least {sample_count}")
    selected = [
        rows[int(((index + 0.5) * len(rows)) / sample_count)]
        for index in range(sample_count)
    ]
    result[locale] = {"available": len(rows), "samples": selected}

print(json.dumps(result, ensure_ascii=False))
