import { readFile } from "node:fs/promises";
import { evaluateConsensus } from "./consensus-metrics.mjs";

const fasttextPath = process.argv[2] || "artifacts/fasttext/fasttext-predictions.json";
const langidPath = process.argv[3] || "artifacts/langidjs/langidjs-predictions.json";
const [fasttext, langid] = await Promise.all([
  readFile(fasttextPath, "utf8").then(JSON.parse),
  readFile(langidPath, "utf8").then(JSON.parse),
]);

const report = evaluateConsensus(fasttext, langid);
if (report.locales.length !== 53 || report.sampleCount !== 10600 ||
    report.development.total !== 5300 || report.heldOutTest.total !== 5300) {
  throw new Error("Expected aligned 53-locale benchmark with 5,300 development and 5,300 held-out samples; got " +
    JSON.stringify({
      locales: report.locales.length,
      total: report.sampleCount,
      development: report.development.total,
      heldOutTest: report.heldOutTest.total,
    }));
}
console.log("W03_FASTTEXT_LANGID_CONSENSUS=" + JSON.stringify(report));
