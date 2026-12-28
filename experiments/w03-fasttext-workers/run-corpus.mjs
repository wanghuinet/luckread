const endpoint = "http://127.0.0.1:8787/detect?text=";
const corpus = (await import("./language-corpus.json", { with: { type: "json" } })).default;
const shortSamples = [
  ["hola", "es"], ["ciao", "it"], ["hello", "en"], ["はい", "ja"],
  ["你好", "zh"], ["สวัสดี", "th"], ["merhaba", "tr"], ["привет", "ru"],
  ["ok", "uncertain"], ["123456", "uncertain"], ["https://example.com", "uncertain"]
];
const results = [];
for (const sample of corpus) {
  const response = await fetch(endpoint + encodeURIComponent(sample.text));
  if (!response.ok) throw new Error("detector endpoint failed: " + response.status);
  const detected = await response.json();
  results.push({ locale: sample.locale, expected: sample.expected, actual: detected.code, prob: detected.prob, wallMs: detected.wallMs, pass: detected.code === sample.expected });
}
const correct = results.filter((item) => item.pass).length;
console.log("FASTTEXT_53_LOCALE_CORPUS=" + JSON.stringify({ total: results.length, correct, accuracy: Number((correct / results.length).toFixed(4)), results }));
const shortResults = [];
for (const [text, expected] of shortSamples) {
  const response = await fetch(endpoint + encodeURIComponent(text));
  if (!response.ok) throw new Error("short-text endpoint failed: " + response.status);
  const detected = await response.json();
  shortResults.push({ text, expected, actual: detected.code, prob: detected.prob, wallMs: detected.wallMs });
}
console.log("FASTTEXT_SHORT_TEXT_DIAGNOSTICS=" + JSON.stringify(shortResults));
