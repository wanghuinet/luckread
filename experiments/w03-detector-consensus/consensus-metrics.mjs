const DEFAULT_THRESHOLDS = [0.55, 0.75, 0.95];

function predictionKey(row) {
  return [row.source, row.split, row.locale, row.sampleIndex].join("|");
}

function indexPredictions(payload, detector) {
  if (!payload || payload.schemaVersion !== 1 || !Array.isArray(payload.predictions)) {
    throw new Error(`${detector} predictions must use schemaVersion 1 and a predictions array`);
  }
  const indexed = new Map();
  for (const row of payload.predictions) {
    if (
      !row ||
      typeof row.source !== "string" ||
      !["dev", "test"].includes(row.split) ||
      typeof row.locale !== "string" ||
      !Number.isInteger(row.sampleIndex) ||
      row.sampleIndex < 0 ||
      typeof row.expected !== "string" ||
      typeof row.actual !== "string" ||
      !Number.isFinite(row.score) ||
      row.score < 0 ||
      typeof row.textLength !== "number" ||
      !Number.isInteger(row.textLength) ||
      row.textLength < 1 ||
      typeof row.textSha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(row.textSha256) ||
      (row.reliable !== null && typeof row.reliable !== "boolean")
    ) {
      throw new Error(`${detector} contains a malformed prediction row`);
    }
    const key = predictionKey(row);
    if (indexed.has(key)) throw new Error(`${detector} contains duplicate sample key ${key}`);
    indexed.set(key, row);
  }
  return indexed;
}

export function joinPredictions(fasttextPayload, langidPayload) {
  const fasttext = indexPredictions(fasttextPayload, "FastText");
  const langid = indexPredictions(langidPayload, "langid.js");
  if (fasttext.size !== langid.size) {
    throw new Error(`Prediction count mismatch: FastText=${fasttext.size}, langid.js=${langid.size}`);
  }
  const joined = [];
  for (const [key, ft] of fasttext) {
    const lid = langid.get(key);
    if (!lid) throw new Error(`langid.js is missing sample ${key}`);
    if (
      ft.expected !== lid.expected ||
      ft.textLength !== lid.textLength ||
      ft.textSha256 !== lid.textSha256 ||
      ft.source !== lid.source ||
      ft.split !== lid.split ||
      ft.locale !== lid.locale
    ) {
      throw new Error(`Detector sample metadata mismatch for ${key}`);
    }
    joined.push({
      source: ft.source,
      split: ft.split,
      locale: ft.locale,
      expected: ft.expected,
      textLength: ft.textLength,
      fasttext: { actual: ft.actual, score: ft.score, reliable: ft.reliable },
      langidjs: { actual: lid.actual, score: lid.score },
    });
  }
  return joined;
}

function summarize(rows, acceptedRows, predicted) {
  const wrong = acceptedRows.filter((row) => predicted(row) !== row.expected);
  const accepted = acceptedRows.length;
  return {
    total: rows.length,
    accepted,
    rejected: rows.length - accepted,
    coverage: rows.length ? Number((accepted / rows.length).toFixed(5)) : 0,
    acceptedWrong: wrong.length,
    acceptedPrecision: accepted ? Number(((accepted - wrong.length) / accepted).toFixed(5)) : null,
    falseAcceptRate: accepted ? Number((wrong.length / accepted).toFixed(5)) : null,
  };
}

function byLocale(rows, acceptedPredicate, predicted) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.locale)) groups.set(row.locale, []);
    groups.get(row.locale).push(row);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([locale, values]) => {
    const accepted = values.filter(acceptedPredicate);
    return { locale, ...summarize(values, accepted, predicted) };
  });
}

function byLength(rows, acceptedPredicate, predicted) {
  const buckets = [
    ["<=20", (n) => n <= 20],
    ["21-50", (n) => n > 20 && n <= 50],
    ["51-100", (n) => n > 50 && n <= 100],
    [">100", (n) => n > 100],
  ];
  return buckets.map(([bucket, predicate]) => {
    const values = rows.filter((row) => predicate(row.textLength));
    return {
      bucket,
      ...summarize(values, values.filter(acceptedPredicate), predicted),
    };
  });
}

function topWrong(rows, acceptedPredicate, predicted) {
  const counts = new Map();
  for (const row of rows.filter(acceptedPredicate)) {
    const actual = predicted(row);
    if (actual === row.expected) continue;
    const key = `${row.expected}->${actual}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 20)
    .map(([pair, count]) => ({ pair, count }));
}

function modelReport(rows, model, threshold) {
  const accepted = (row) => {
    const value = row[model];
    return Number.isFinite(value.score) &&
      value.score >= threshold &&
      (model !== "fasttext" || value.reliable !== false);
  };
  const predicted = (row) => row[model].actual;
  const acceptedRows = rows.filter(accepted);
  return {
    threshold,
    overall: summarize(rows, acceptedRows, predicted),
    byLocale: byLocale(rows, accepted, predicted),
  };
}

function consensusReport(rows, fasttextThreshold, langidThreshold) {
  const accepted = (row) =>
    row.fasttext.actual === row.langidjs.actual &&
    row.fasttext.reliable !== false &&
    Number.isFinite(row.fasttext.score) &&
    Number.isFinite(row.langidjs.score) &&
    row.fasttext.score >= fasttextThreshold &&
    row.langidjs.score >= langidThreshold;
  const predicted = (row) => row.fasttext.actual;
  const acceptedRows = rows.filter(accepted);
  return {
    fasttextThreshold,
    langidThreshold,
    overall: summarize(rows, acceptedRows, predicted),
    byLocale: byLocale(rows, accepted, predicted),
    byLength: byLength(rows, accepted, predicted),
    topAcceptedWrong: topWrong(rows, accepted, predicted),
  };
}

export function evaluateSplit(rows, thresholds = DEFAULT_THRESHOLDS) {
  const agreed = rows.filter((row) => row.fasttext.actual === row.langidjs.actual);
  const agreement = {
    ...summarize(rows, agreed, (row) => row.fasttext.actual),
    byLocale: byLocale(rows, (row) => row.fasttext.actual === row.langidjs.actual, (row) => row.fasttext.actual),
  };
  return {
    total: rows.length,
    agreement,
    fasttextBaselines: thresholds.map((threshold) => modelReport(rows, "fasttext", threshold)),
    langidjsBaselines: thresholds.map((threshold) => modelReport(rows, "langidjs", threshold)),
    consensus: thresholds.flatMap((fasttextThreshold) =>
      thresholds.map((langidThreshold) => consensusReport(rows, fasttextThreshold, langidThreshold))
    ),
  };
}

export function evaluateConsensus(fasttextPayload, langidPayload) {
  const joined = joinPredictions(fasttextPayload, langidPayload);
  const locales = [...new Set(joined.map((row) => row.locale))].sort();
  const dev = joined.filter((row) => row.split === "dev");
  const test = joined.filter((row) => row.split === "test");
  return {
    schemaVersion: 1,
    detectorPair: ["fastText lid.176.ftz", "langid.js 97-language model"],
    locales,
    sampleCount: joined.length,
    development: evaluateSplit(dev),
    heldOutTest: evaluateSplit(test),
    policy: "Agreement and thresholds are diagnostic only. Scores are not calibrated probabilities. This report does not admit a production detector.",
  };
}
