const endpoint = "http://127.0.0.1:8787/detect?text=";
const corpus = (await import("./language-corpus.json", { with: { type: "json" } })).default;
const confusionCorpus = (await import("./confusion-corpus.json", { with: { type: "json" } })).default;
const shortSamples = [
  ["hola", "es"], ["ciao", "it"], ["hello", "en"], ["はい", "ja"],
  ["你好", "zh"], ["สวัสดี", "th"], ["merhaba", "tr"], ["привет", "ru"],
  ["ok", "uncertain"], ["123456", "uncertain"], ["https://example.com", "uncertain"]
];
async function detect(text) {
  const response = await fetch(endpoint + encodeURIComponent(text));
  if (!response.ok) throw new Error("detector endpoint failed: " + response.status);
  return response.json();
}
const results = [];
for (const sample of corpus) {
  const detected = await detect(sample.text);
  results.push({ locale: sample.locale, expected: sample.expected, actual: detected.code, prob: detected.prob, wallMs: detected.wallMs, pass: detected.code === sample.expected });
}
const correct = results.filter((item) => item.pass).length;
const threshold = 0.55;
const accepted = results.filter((item) => Number.isFinite(item.prob) && item.prob >= threshold);
const acceptedWrong = accepted.filter((item) => !item.pass);
console.log("FASTTEXT_53_LOCALE_CORPUS=" + JSON.stringify({ total: results.length, correct, accuracy: Number((correct / results.length).toFixed(4)), diagnosticThreshold: threshold, acceptedAtThreshold: accepted.length, acceptedWrong: acceptedWrong.length, rejectedAtThreshold: results.length - accepted.length, results }));
const confusionResults = [];
for (const sample of confusionCorpus) {
  const detected = await detect(sample.text);
  confusionResults.push({ group: sample.group, locale: sample.locale, expected: sample.expected, actual: detected.code, prob: detected.prob, pass: detected.code === sample.expected });
}
console.log("FASTTEXT_CONFUSION_PAIRS=" + JSON.stringify({ total: confusionResults.length, correct: confusionResults.filter((x) => x.pass).length, results: confusionResults }));
const shortResults = [];
for (const [text, expected] of shortSamples) {
  const detected = await detect(text);
  const codePoints = [...text].length;
  shortResults.push({ text, expected, actual: detected.code, prob: detected.prob, codePoints, diagnosticLengthGate: codePoints >= 20, diagnosticScoreGate: Number.isFinite(detected.prob) && detected.prob >= threshold });
}
console.log("FASTTEXT_SHORT_TEXT_DIAGNOSTICS=" + JSON.stringify(shortResults));
