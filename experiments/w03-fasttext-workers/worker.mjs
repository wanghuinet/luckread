import "./wasm_exec.js";
import detectorWasm from "./detector.wasm";

let detectorReady;

async function initializeDetector() {
  if (!detectorReady) {
    detectorReady = (async () => {
      const go = new Go();
      const instance = new WebAssembly.Instance(detectorWasm, go.importObject);
      const runtime = go.run(instance);
      runtime.catch((error) => {
        globalThis.fastTextRuntimeError = String(error);
      });
      const deadline = Date.now() + 5000;
      while (typeof globalThis.fastTextDetect !== "function") {
        if (globalThis.fastTextInitError) throw new Error(globalThis.fastTextInitError);
        if (globalThis.fastTextRuntimeError) throw new Error(globalThis.fastTextRuntimeError);
        if (Date.now() > deadline) throw new Error("Go WASM detector initialization timed out");
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    })();
  }
  return detectorReady;
}

function detectOne(text) {
  return JSON.parse(globalThis.fastTextDetect(text));
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const started = performance.now();
    try {
      await initializeDetector();

      if (url.pathname === "/detect") {
        const text = url.searchParams.get("text") ?? "";
        if (!text || text.length > 4000) {
          return Response.json({ error: "invalid_text" }, { status: 400 });
        }
        return Response.json({
          ...detectOne(text),
          wallMs: Number((performance.now() - started).toFixed(3)),
        });
      }

      if (url.pathname === "/detect-batch") {
        if (request.method !== "POST") {
          return Response.json({ error: "method_not_allowed" }, { status: 405 });
        }
        const body = await request.json();
        if (
          !body ||
          !Array.isArray(body.texts) ||
          body.texts.length < 1 ||
          body.texts.length > 200 ||
          body.texts.some((text) => typeof text !== "string" || !text.trim() || text.length > 4000)
        ) {
          return Response.json({ error: "invalid_batch" }, { status: 400 });
        }
        const results = body.texts.map(detectOne);
        return Response.json({
          results,
          batchSize: results.length,
          wallMs: Number((performance.now() - started).toFixed(3)),
        });
      }

      return Response.json({ error: "not_found" }, { status: 404 });
    } catch (error) {
      return Response.json(
        { error: "detector_unavailable", detail: String(error) },
        { status: 503 },
      );
    }
  },
};
