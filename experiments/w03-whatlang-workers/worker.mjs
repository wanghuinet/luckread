import detectorWasm from "./whatlang.wasm";

const ISO3_TO_LOCALE = {
  eng: "en", rus: "ru", cmn: "zh", spa: "es", por: "pt", ita: "it", ben: "bn",
  fra: "fr", deu: "de", ukr: "uk", ara: "ar", hin: "hi", jpn: "ja",
  heb: "he", pol: "pl", amh: "am", jav: "jv", kor: "ko", nob: "no",
  dan: "da", swe: "sv", fin: "fi", tur: "tr", nld: "nl", hun: "hu",
  ces: "cs", ell: "el", bul: "bg", bel: "be", mar: "mr", kan: "kn",
  ron: "ro", slv: "sl", hrv: "hr", srp: "sr", mkd: "mk", lit: "lt",
  lav: "lv", est: "et", tam: "ta", vie: "vi", urd: "ur", tha: "th",
  guj: "gu", uzb: "uz", pan: "pa", aze: "az", ind: "id", tel: "te",
  pes: "fa", mal: "ml", ori: "or", mya: "my", nep: "ne", sin: "si",
  khm: "km", tuk: "tk", aka: "ak", zul: "zu", sna: "sn", afr: "af",
  lat: "la", slk: "sk", cat: "ca", tgl: "tl", hye: "hy", cym: "cy",
  epo: "eo", yid: "yi",
};

let exportsPromise;

async function getExports() {
  if (!exportsPromise) {
    exportsPromise = Promise.resolve(new WebAssembly.Instance(detectorWasm, {}).exports);
  }
  return exportsPromise;
}

function detectOne(exports, text) {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length === 0 || bytes.length > 16_384) {
    return { code: null, iso3: null, prob: 0, reliable: false };
  }

  const pointer = Number(exports.alloc(bytes.length));
  new Uint8Array(exports.memory.buffer, pointer, bytes.length).set(bytes);

  let packed;
  try {
    packed = exports.detect(pointer, bytes.length);
  } finally {
    exports.dealloc(pointer, bytes.length);
  }

  if (packed === 0n) {
    return { code: null, iso3: null, prob: 0, reliable: false };
  }

  const codeBits = packed & 0x00ff_ffffn;
  const iso3 = String.fromCharCode(
    Number(codeBits & 0xffn),
    Number((codeBits >> 8n) & 0xffn),
    Number((codeBits >> 16n) & 0xffn),
  );
  const prob = Number((packed >> 24n) & 0xffffn) / 65_535;
  const reliable = ((packed >> 40n) & 1n) === 1n;

  return {
    code: ISO3_TO_LOCALE[iso3] ?? iso3,
    iso3,
    prob,
    reliable,
  };
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const started = performance.now();

    try {
      const exports = await getExports();

      if (url.pathname === "/detect") {
        const text = url.searchParams.get("text") ?? "";
        if (!text || text.length > 4000) {
          return Response.json({ error: "invalid_text" }, { status: 400 });
        }
        return Response.json({
          ...detectOne(exports, text),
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
        const results = body.texts.map((text) => detectOne(exports, text));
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
