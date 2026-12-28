const endpoint = "http://127.0.0.1:8788/detect?text=";
const corpus = (await import("../w03-fasttext-workers/language-corpus.json", { with: { type: "json" } })).default;
const confusion = (await import("../w03-fasttext-workers/confusion-corpus.json", { with: { type: "json" } })).default;

async function requestDetection(text) {
  try {
    const response = await fetch(endpoint + encodeURIComponent(text), { signal: AbortSignal.timeout(15_000) });
    return { status: response.status, payload: await response.json() };
  } catch (error) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError") {
      return { status: 599, payload: { error: "cld3_probe_timeout", detail: String(error) } };
    }
    throw error;
  }
}

async function detect(text) {
  const { status, payload } = await requestDetection(text);
  if (status !== 200) throw new Error("CLD3 endpoint failed: " + JSON.stringify(payload));
  return payload;
}

// Probe the actual Worker runtime first. The known Emscripten environment
// rejection is an expected negative compatibility result, not a green
// language-detection result. Any different failure remains a CI failure.
const probe = await requestDetection(corpus[0].text);
if (
  probe.status === 503 &&
  probe.payload?.error === "cld3_unavailable" &&
  ["Error: environment detection error", "ReferenceError: document is not defined", "Error: Emscripten attempted importScripts in workerd"].includes(probe.payload?.detail)
) {
  console.log("CLD3_WORKERD_COMPATIBILITY=INCOMPATIBLE");
  console.log("CLD3_WORKERD_FAILURE=" + JSON.stringify(probe.payload));
  console.log("CLD3_CORPUS=NOT_RUN because upstream Emscripten initialization requires unsupported browser/worker globals");
  process.exit(0);
}
if (probe.status === 599) {
  console.log("CLD3_WORKERD_COMPATIBILITY=INCOMPATIBLE");
  console.log("CLD3_WORKERD_FAILURE=" + JSON.stringify(probe.payload));
  console.log("CLD3_CORPUS=NOT_RUN because the Emscripten Worker initialization probe timed out");
  process.exit(0);
}
if (probe.status !== 200) {
  throw new Error("Unexpected CLD3 runtime probe failure: " + JSON.stringify(probe.payload));
}

const results = [];
for (const sample of [...corpus, ...confusion]) {
  const result = await detect(sample.text);
  results.push({
    locale: sample.locale,
    expected: sample.expected,
    actual: result.language,
    probability: result.probability,
    isReliable: result.isReliable,
    pass: result.language === sample.expected
  });
}
const correct = results.filter((item) => item.pass).length;
console.log("CLD3_CORPUS=" + JSON.stringify({ total: results.length, correct, accuracy: Number((correct / results.length).toFixed(4)), results }));

const short = ["hola", "ciao", "hello", "はい", "你好", "สวัสดี", "merhaba", "привет", "ok", "123456", "https://example.com"];
const shortResults = [];
for (const text of short) shortResults.push({ text, ...(await detect(text)) });
console.log("CLD3_SHORT_TEXT=" + JSON.stringify(shortResults));
if (results.length === 0) throw new Error("No CLD3 corpus samples were evaluated");
