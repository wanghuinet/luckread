import { loadModule } from "cld3-asm";

let factoryPromise;

function applyWorkerdWorkerShim() {
  if (typeof globalThis.location === "undefined") {
    Object.defineProperty(globalThis, "location", {
      value: new URL("https://workerd.local/"),
      configurable: true,
    });
  }
  if (typeof globalThis.importScripts === "undefined") {
    Object.defineProperty(globalThis, "importScripts", {
      value: () => {
        throw new Error("Emscripten attempted importScripts in workerd");
      },
      configurable: true,
    });
  }
}

async function getIdentifier() {
  if (!factoryPromise) {
    applyWorkerdWorkerShim();
    factoryPromise = loadModule({ timeout: 10000 }).then((factory) => factory.create(0, 10000));
  }
  return factoryPromise;
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname !== "/detect") return Response.json({ error: "not_found" }, { status: 404 });
    const text = url.searchParams.get("text") ?? "";
    if (!text || new TextEncoder().encode(text).byteLength > 10000) {
      return Response.json({ error: "invalid_text" }, { status: 400 });
    }
    const started = performance.now();
    try {
      const identifier = await getIdentifier();
      const result = identifier.findLanguage(text);
      const spans = identifier.findMostFrequentLanguages(text, 3);
      return Response.json({
        language: result.language,
        probability: result.probability,
        isReliable: result.is_reliable,
        proportion: result.proportion,
        spans,
        wallMs: Number((performance.now() - started).toFixed(3))
      });
    } catch (error) {
      return Response.json({ error: "cld3_unavailable", detail: String(error) }, { status: 503 });
    }
  }
};
