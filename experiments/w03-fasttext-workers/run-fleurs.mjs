import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";

const endpoint = process.env.DETECTOR_ENDPOINT || "http://127.0.0.1:8787/detect-batch";
const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const fleursRevision = "70bb2e84b976b7e960aa89f1c648e09c59f894dd";
const massiveRevision = "cf8448dca459d700b8a250b270e57f6d1444bf3e";
const sampleCount = 100;
const batchSize = 200;

const fleursLocales = [
  ["en", "en", "en_us"], ["zh", "zh", "cmn_hans_cn"],
  ["es", "es", "es_419"], ["fr", "fr", "fr_fr"],
  ["de", "de", "de_de"], ["pt", "pt", "pt_br"],
  ["ja", "ja", "ja_jp"], ["ko", "ko", "ko_kr"],
  ["ar", "ar", "ar_eg"], ["hi", "hi", "hi_in"],
  ["id", "id", "id_id"], ["tr", "tr", "tr_tr"],
  ["ru", "ru", "ru_ru"], ["vi", "vi", "vi_vn"],
  ["it", "it", "it_it"], ["pl", "pl", "pl_pl"],
  ["nl", "nl", "nl_nl"], ["th", "th", "th_th"],
  ["fa", "fa", "fa_ir"], ["bn", "bn", "bn_in"],
  ["ur", "ur", "ur_pk"], ["ms", "ms", "ms_my"],
  ["fil", "tl", "fil_ph"], ["sv", "sv", "sv_se"],
  ["no", "no", "nb_no"], ["he", "he", "he_il"],
  ["el", "el", "el_gr"], ["az", "az", "az_az"],
  ["bg", "bg", "bg_bg"], ["my", "my", "my_mm"],
  ["km", "km", "km_kh"], ["ca", "ca", "ca_es"],
  ["ceb", "ceb", "ceb_ph"], ["hr", "hr", "hr_hr"],
  ["cs", "cs", "cs_cz"], ["da", "da", "da_dk"],
  ["et", "et", "et_ee"], ["fi", "fi", "fi_fi"],
  ["hu", "hu", "hu_hu"],
  ["ga", "ga", "ga_ie"], ["jv", "jv", "jv_id"],
  ["kk", "kk", "kk_kz"], ["lv", "lv", "lv_lv"],
  ["lt", "lt", "lt_lt"], ["ro", "ro", "ro_ro"],
  ["sk", "sk", "sk_sk"], ["sl", "sl", "sl_si"],
  ["sw", "sw", "sw_ke"], ["uk", "uk", "uk_ua"],
  ["uz", "uz", "uz_uz"],
];

const massiveLocales = [
  ["sq", "sq-AL"],
  ["tw", "zh-TW"],
  ["is", "is-IS"],
];

function evenlySample(rows, count) {
  if (rows.length <= count) return rows;
  const selected = [];
  for (let i = 0; i < count; i += 1) {
    const index = Math.floor(((i + 0.5) * rows.length) / count);
    selected.push(rows[index]);
  }
  return selected;
}

async function mapLimit(items, limit, mapper) {
  const output = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: limit }, async () => {
    while (true) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      output[index] = await mapper(items[index]);
    }
  }));
  return output;
}

async function fetchWithRetry(url, label) {
  let lastError;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const response = await fetch(url, { headers: { "user-agent": "LuckRead-W03-detector-benchmark/1.0" } });
      if (!response.ok) throw new Error(`${label}: HTTP ${response.status}`);
      return response;
    } catch (error) {
      lastError = error;
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
    }
  }
  throw lastError;
}

function parseFleursTsv(tsv, locale, expected, split) {
  const rows = [];
  const seenSentenceIds = new Set();
  for (const line of tsv.split(/\r?\n/)) {
    if (!line) continue;
    const fields = line.split("\t");
    const sentenceId = fields[0];
    const text = (fields[2] || fields[3] || "").trim();
    if (!sentenceId || seenSentenceIds.has(sentenceId) || !text) continue;
    seenSentenceIds.add(sentenceId);
    rows.push({ source: "FLEURS", split, locale, expected, text });
  }
  const minimumSampleCount = 25;
  if (rows.length < minimumSampleCount) {
    throw new Error(`FLEURS ${locale}/${split} only provided ${rows.length} unique sentence rows; minimum is ${minimumSampleCount}`);
  }
  return evenlySample(rows, Math.min(sampleCount, rows.length));
}

async function loadFleurs() {
  const jobs = fleursLocales.flatMap(([locale, expected, config]) =>
    ["dev", "test"].map((split) => ({ locale, expected, config, split }))
  );
  const loaded = await mapLimit(jobs, 4, async ({ locale, expected, config, split }) => {
    const url = `https://huggingface.co/datasets/google/fleurs/resolve/${fleursRevision}/data/${config}/${split}.tsv`;
    const response = await fetchWithRetry(url, `FLEURS ${config}/${split}`);
    const text = await response.text();
    return parseFleursTsv(text, locale, expected, split);
  });
  return loaded.flat();
}

async function readMassiveSplit(split) {
  const url = `https://huggingface.co/datasets/AmazonScience/massive/resolve/${massiveRevision}/all/massive-${split}.parquet`;
  const response = await fetchWithRetry(url, `MASSIVE all/${split}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const directory = await mkdtemp(join(tmpdir(), "luckread-massive-"));
  const filePath = join(directory, "rows.parquet");
  try {
    await writeFile(filePath, bytes);
    const locales = massiveLocales.map(([, config]) => config).join(",");
    const parsed = spawnSync("python3", [join(scriptDirectory, "read-massive-parquet.py"), filePath, locales, String(sampleCount)], {
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
    });
    if (parsed.status !== 0) {
      throw new Error("MASSIVE parquet parsing failed: " + (parsed.stderr || parsed.stdout));
    }
    const rowsByLocale = JSON.parse(parsed.stdout);
    for (const [locale, config] of massiveLocales) {
      if (!Array.isArray(rowsByLocale[config]?.samples) || rowsByLocale[config].samples.length !== sampleCount) {
        throw new Error(`MASSIVE ${config}/${split} only provided ${rowsByLocale[config]?.available ?? 0} utterances`);
      }
    }
    return rowsByLocale;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function loadMassive() {
  const splits = await mapLimit(["validation", "test"], 2, async (split) => ({
    split,
    rowsByLocale: await readMassiveSplit(split),
  }));
  return splits.flatMap(({ split, rowsByLocale }) =>
    massiveLocales.flatMap(([locale, config]) =>
      rowsByLocale[config].samples.map((text) => ({
        source: "MASSIVE",
        split: split === "validation" ? "dev" : "test",
        locale,
        expected: locale === "tw" ? "zh" : locale,
        text,
      }))
    )
  );
}

async function detectAll(samples) {
  const predictions = [];
  for (let offset = 0; offset < samples.length; offset += batchSize) {
    const batch = samples.slice(offset, offset + batchSize);
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ texts: batch.map((sample) => sample.text) }),
    });
    const payload = await response.json();
    if (!response.ok || !Array.isArray(payload.results) || payload.results.length !== batch.length) {
      throw new Error("FastText batch endpoint failed: " + JSON.stringify(payload));
    }
    for (let i = 0; i < batch.length; i += 1) {
      predictions.push({
        ...batch[i],
        sampleIndex: offset + i,
        actual: payload.results[i].code,
        score: Number(payload.results[i].prob),
        reliable: payload.results[i].reliable,
      });
    }
  }
  return predictions;
}

function metrics(samples, threshold) {
  const builtInReliable = samples.filter((sample) => sample.reliable !== false);
  const accepted = samples.filter((sample) => sample.reliable !== false && Number.isFinite(sample.score) && sample.score >= threshold);
  const acceptedWrong = accepted.filter((sample) => sample.actual !== sample.expected);
  const correct = samples.filter((sample) => sample.actual === sample.expected).length;
  return {
    total: samples.length,
    correct,
    accuracy: Number((correct / samples.length).toFixed(5)),
    builtInReliable: builtInReliable.length,
    builtInReliabilityCoverage: Number((builtInReliable.length / samples.length).toFixed(5)),
    accepted: accepted.length,
    rejected: samples.length - accepted.length,
    coverage: Number((accepted.length / samples.length).toFixed(5)),
    acceptedWrong: acceptedWrong.length,
    acceptedPrecision: accepted.length ? Number(((accepted.length - acceptedWrong.length) / accepted.length).toFixed(5)) : null,
    falseAcceptRate: accepted.length ? Number((acceptedWrong.length / accepted.length).toFixed(5)) : null,
  };
}

function byLocale(samples, threshold) {
  const groups = new Map();
  for (const sample of samples) {
    const key = sample.locale;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(sample);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([locale, rows]) => ({
    locale,
    source: rows[0].source,
    ...metrics(rows, threshold),
  }));
}

function byLength(samples, threshold) {
  const buckets = [
    ["<=20", (n) => n <= 20],
    ["21-50", (n) => n > 20 && n <= 50],
    ["51-100", (n) => n > 50 && n <= 100],
    [">100", (n) => n > 100],
  ];
  return buckets.map(([bucket, predicate]) => {
    const rows = samples.filter((sample) => predicate([...sample.text].length));
    return { bucket, ...metrics(rows, threshold) };
  });
}

function topConfusions(samples) {
  const counts = new Map();
  for (const sample of samples) {
    if (sample.actual === sample.expected) continue;
    const key = `${sample.expected}->${sample.actual}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 30)
    .map(([pair, count]) => ({ pair, count }));
}

function topAcceptedWrong(samples, threshold) {
  const counts = new Map();
  for (const sample of samples) {
    if (sample.actual === sample.expected || sample.reliable === false || !Number.isFinite(sample.score) || sample.score < threshold) continue;
    const key = `${sample.expected}->${sample.actual}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 30)
    .map(([pair, count]) => ({ pair, count }));
}

const [fleurs, massive] = await Promise.all([loadFleurs(), loadMassive()]);
const samples = [...fleurs, ...massive];
const locales = [...new Set(samples.map((sample) => sample.locale))].sort();
if (locales.length !== 53) {
  throw new Error(`Expected 53 LuckRead locales in benchmark; received ${locales.length}: ${locales.join(",")}`);
}

const dev = await detectAll(samples.filter((sample) => sample.split === "dev"));
const test = await detectAll(samples.filter((sample) => sample.split === "test"));
const thresholds = [0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95];

const predictionsOutput = process.env.PREDICTIONS_OUTPUT;
if (predictionsOutput) {
  const predictions = [...dev, ...test].map((sample) => ({
    source: sample.source,
    split: sample.split,
    sampleIndex: sample.sampleIndex,
    locale: sample.locale,
    expected: sample.expected,
    actual: sample.actual,
    score: sample.score,
    reliable: typeof sample.reliable === "boolean" ? sample.reliable : null,
    textLength: [...sample.text].length,
    textSha256: createHash("sha256").update(sample.text, "utf8").digest("hex"),
  }));
  await writeFile(predictionsOutput, JSON.stringify({
    schemaVersion: 1,
    detector: process.env.DETECTOR_NAME || "unspecified",
    predictions,
  }));
}

console.log("FASTTEXT_FLEURS_MASSIVE_BENCHMARK=" + JSON.stringify({
  model: "fastText lid.176.ftz",
  sources: {
    fleurs: { revision: fleursRevision, license: "CC-BY-4.0", localeCount: fleursLocales.length, maxSamplesPerLocalePerSplit: sampleCount, minUniqueSentenceCount: 25 },
    massive: { revision: massiveRevision, license: "CC-BY-4.0", localeCount: massiveLocales.length, samplesPerLocalePerSplit: sampleCount },
  },
  coverage: { locales: locales.length, devSamples: dev.length, heldOutTestSamples: test.length },
  development: {
    overall: metrics(dev, 0.55),
    thresholdCurve: thresholds.map((threshold) => ({ threshold, ...metrics(dev, threshold) })),
    byLocaleAt055: byLocale(dev, 0.55),
  },
  heldOutTest: {
    overall: metrics(test, 0.55),
    thresholdCurve: thresholds.map((threshold) => ({ threshold, ...metrics(test, threshold) })),
    byLocaleAt055: byLocale(test, 0.55),
    byLocaleAt095: byLocale(test, 0.95),
    byLengthAt055: byLength(test, 0.55),
    topConfusions: topConfusions(test),
    topAcceptedWrongAt055: topAcceptedWrong(test, 0.55),
    topAcceptedWrongAt095: topAcceptedWrong(test, 0.95),
  },
  policy: "All thresholds are diagnostic only. No production threshold or detector admission is established by this benchmark.",
}));
