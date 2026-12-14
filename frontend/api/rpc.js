// Same-origin JSON-RPC proxy to GenLayer Studionet.
// Some browsers/networks cannot reach studio.genlayer.com directly
// ("An unknown RPC error occurred" / "Failed to fetch"), so the app
// posts here and this function forwards server-side to the same
// endpoint SkillProof uses.
const UPSTREAM = "https://studio.genlayer.com/api";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  try {
    const body = typeof req.body === "string" ? req.body : JSON.stringify(req.body ?? {});
    const upstream = await fetch(UPSTREAM, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    const text = await upstream.text();
    res.setHeader("Content-Type", "application/json");
    return res.status(upstream.status).send(text);
  } catch (e) {
    return res.status(502).json({
      jsonrpc: "2.0",
      id: req.body?.id ?? null,
      error: { code: -32603, message: "RPC proxy upstream failed: " + (e?.message || e) },
    });
  }
}
