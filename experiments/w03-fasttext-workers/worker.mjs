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
        if (globalThis.fastTextInitError) {
          throw new Error(globalThis.fastTextInitError);
        }
        if (globalThis.fastTextRuntimeError) {
          throw new Error(globalThis.fastTextRuntimeError);
        }
        if (Date.now() > deadline) {
          throw new Error("Go WASM detector initialization timed out");
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    })();
  }
  return detectorReady;
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname !== "/detect") {
      return Response.json({ error: "not_found" }, { status: 404 });
    }
    const text = url.searchParams.get("text") ?? "";
    if (!text || text.length > 4000) {
      return Response.json({ error: "invalid_text" }, { status: 400 });
    }
    const started = performance.now();
    try {
      await initializeDetector();
      const result = JSON.parse(globalThis.fastTextDetect(text));
      return Response.json({
        ...result,
        wallMs: Number((performance.now() - started).toFixed(3)),
      });
    } catch (error) {
      return Response.json(
        { error: "detector_unavailable", detail: String(error) },
        { status: 503 },
      );
    }
  },
};
