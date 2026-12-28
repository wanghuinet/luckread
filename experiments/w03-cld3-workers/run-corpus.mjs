const endpoint = "http://127.0.0.1:8788/detect?text=";
const corpus = (await import("../w03-fasttext-workers/language-corpus.json", { with: { type: "json" } })).default;
const confusion = (await import("../w03-fasttext-workers/confusion-corpus.json", { with: { type: "json" } })).default;
async function detect(text) {
  const response = await fetch(endpoint + encodeURIComponent(text));
  const payload = await response.json();
  if (!response.ok) throw new Error("CLD3 endpoint failed: " + JSON.stringify(payload));
  return payload;
}
const results = [];
for (const sample of [...corpus, ...confusion]) {
  const result = await detect(sample.text);
  results.push({ locale: sample.locale, expected: sample.expected, actual: result.language, probability: result.probability, isReliable: result.isReliable, pass: result.language === sample.expected });
}
const correct = results.filter((item) => item.pass).length;
console.log("CLD3_CORPUS=" + JSON.stringify({ total: results.length, correct, accuracy: Number((correct / results.length).toFixed(4)), results }));
const short = ["hola", "ciao", "hello", "はい", "你好", "สวัสดี", "merhaba", "привет", "ok", "123456", "https://example.com"];
const shortResults = [];
for (const text of short) shortResults.push({ text, ...(await detect(text)) });
console.log("CLD3_SHORT_TEXT=" + JSON.stringify(shortResults));
if (results.length === 0) throw new Error("No CLD3 corpus samples were evaluated");
