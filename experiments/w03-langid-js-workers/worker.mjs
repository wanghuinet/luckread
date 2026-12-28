import langid from "./langid-bundle.js";

const PRODUCT_CODE_ALIASES = {
  nb: "no",
};

function detectOne(text) {
  const ranked = langid.rank(text);
  if (!Array.isArray(ranked) || ranked.length < 2) {
    return { code: null, prob: 0, margin: 0 };
  }

  const topLogprob = ranked[0].logprob;
  let denominator = 0;
  const weights = ranked.map((item) => {
    const weight = Math.exp(item.logprob - topLogprob);
    denominator += weight;
    return weight;
  });

  const prob = denominator > 0 ? weights[0] / denominator : 0;
  return {
    code: PRODUCT_CODE_ALIASES[ranked[0].lang] ?? ranked[0].lang,
    prob,
    margin: ranked[0].logprob - ranked[1].logprob,
    modelCode: ranked[0].lang,
  };
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const started = performance.now();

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
  },
};
