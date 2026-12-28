import test from "node:test";
import assert from "node:assert/strict";
import { evaluateSplit, joinPredictions } from "./consensus-metrics.mjs";

const hash = (value) => value.repeat(64).slice(0, 64);
const row = (overrides = {}) => ({
  source: "FLEURS",
  split: "test",
  locale: "en",
  sampleIndex: 0,
  expected: "en",
  actual: "en",
  score: 0.9,
  reliable: null,
  textLength: 42,
  textSha256: hash("a"),
  ...overrides,
});
const payload = (predictions) => ({ schemaVersion: 1, predictions });

test("joins detector outputs by stable sample identity, not array order", () => {
  const fast = payload([row(), row({ locale: "fr", sampleIndex: 1, expected: "fr", actual: "fr", textSha256: hash("b") })]);
  const lang = payload([
    row({ locale: "fr", sampleIndex: 1, expected: "fr", actual: "fr", textSha256: hash("b") }),
    row(),
  ]);
  const joined = joinPredictions(fast, lang);
  assert.equal(joined.length, 2);
  assert.equal(joined[0].locale, "en");
  assert.equal(joined[1].locale, "fr");
});

test("rejects missing samples and duplicate fingerprints", () => {
  assert.throws(
    () => joinPredictions(payload([row()]), payload([])),
    /Prediction count mismatch/,
  );
  assert.throws(
    () => joinPredictions(payload([row(), row()]), payload([row()])),
    /duplicate sample key/,
  );
});

test("rejects detector outputs for different expected text metadata", () => {
  const fast = payload([row()]);
  const lang = payload([row({ expected: "fr" })]);
  assert.throws(() => joinPredictions(fast, lang), /metadata mismatch/);
});

test("consensus accepts only matching predictions above both thresholds", () => {
  const rows = [
    {
      ...row(),
      fasttext: { actual: "en", score: 0.9, reliable: true },
      langidjs: { actual: "en", score: 0.8 },
    },
    {
      ...row({ locale: "fr", expected: "fr", textSha256: hash("b") }),
      fasttext: { actual: "fr", score: 0.9, reliable: true },
      langidjs: { actual: "en", score: 0.99 },
    },
    {
      ...row({ locale: "de", expected: "de", textSha256: hash("c") }),
      fasttext: { actual: "de", score: 0.4, reliable: true },
      langidjs: { actual: "de", score: 0.99 },
    },
    {
      ...row({ locale: "es", expected: "es", textSha256: hash("d") }),
      fasttext: { actual: "es", score: 0.99, reliable: false },
      langidjs: { actual: "es", score: 0.99 },
    },
  ];
  const report = evaluateSplit(rows, [0.55]);
  const result = report.consensus[0];
  assert.equal(result.overall.total, 4);
  assert.equal(result.overall.accepted, 1);
  assert.equal(result.overall.acceptedWrong, 0);
  assert.equal(result.overall.coverage, 0.25);
});

test("reports zero consensus coverage for a locale unsupported by langid.js", () => {
  const rows = [
    {
      ...row({ locale: "ceb", expected: "ceb", textSha256: hash("e") }),
      fasttext: { actual: "ceb", score: 0.99, reliable: true },
      langidjs: { actual: "tl", score: 0.99 },
    },
  ];
  const report = evaluateSplit(rows, [0.55]);
  assert.equal(report.consensus[0].byLocale[0].locale, "ceb");
  assert.equal(report.consensus[0].byLocale[0].accepted, 0);
});
