// Long-term memory: the rules the owner kept, stored in Airtable.
// GET  → active rules of this store: { configured: true, rules: [{ id, text, topic, at }] }
// POST { text, topic }          → adds a rule (Active = true)
// POST { action: "forget", id } → sets Active = false (the rule stays in Airtable, for measurement)
// Without AIRTABLE_TOKEN, AIRTABLE_BASE or AIRTABLE_RULES_TABLE: 200 { configured: false, reason: "not configured" },
// and the page stays on the copy kept in the browser. Nothing visible changes for the visitor.
const { checkAccess } = require("../lib/access");

let STORE_NAME = "";
try { STORE_NAME = require("../../data/store.json").name || ""; } catch {}

const MAX_RULES = 20; // the agent never gets more than this
const MAX_LENGTH = 200; // characters per rule
const TOPICS = ["wismo", "returns", "product", "discount", "cancel"];

const json = (statusCode, body) => ({
  statusCode,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

// One line of plain text: no line breaks, no runaway length.
const cleanText = (s) => String(s || "").replace(/\s+/g, " ").trim().slice(0, MAX_LENGTH);
// Airtable formulas use '…' strings: escape backslashes and quotes.
const formulaString = (s) => "'" + String(s).replace(/\\/g, "\\\\").replace(/'/g, "\\'") + "'";

async function airtable(path, options = {}) {
  const { AIRTABLE_TOKEN, AIRTABLE_BASE, AIRTABLE_RULES_TABLE } = process.env;
  const url = `https://api.airtable.com/v0/${AIRTABLE_BASE}/${encodeURIComponent(AIRTABLE_RULES_TABLE)}${path}`;
  const res = await fetch(url, {
    ...options,
    headers: { Authorization: `Bearer ${AIRTABLE_TOKEN}`, "content-type": "application/json" },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`Airtable ${res.status} ${JSON.stringify(body.error || body).slice(0, 200)}`);
    err.status = res.status;
    throw err;
  }
  return body;
}

const toRule = (r) => ({ id: r.id, text: r.fields.Text || "", topic: r.fields.Topic || "", at: r.fields.At || "" });

exports.handler = async (event) => {
  const { AIRTABLE_TOKEN, AIRTABLE_BASE, AIRTABLE_RULES_TABLE } = process.env;
  const access = checkAccess(event);
  if (!access.ok) return json(401, { error: "wrong_code" });
  if (!AIRTABLE_TOKEN || !AIRTABLE_BASE || !AIRTABLE_RULES_TABLE) return json(200, { configured: false, reason: "not configured" });

  try {
    if (event.httpMethod === "GET") {
      const formula = `AND({Active}, {Store} = ${formulaString(STORE_NAME)})`;
      const q = `?filterByFormula=${encodeURIComponent(formula)}&sort%5B0%5D%5Bfield%5D=At&sort%5B0%5D%5Bdirection%5D=asc&pageSize=${MAX_RULES}`;
      const body = await airtable(q);
      return json(200, { configured: true, rules: (body.records || []).map(toRule).filter((r) => r.text) });
    }

    if (event.httpMethod !== "POST") return json(405, { error: "GET or POST only" });
    let input;
    try { input = JSON.parse(event.body || "{}"); } catch { return json(400, { error: "bad_request" }); }

    if (input.action === "forget") {
      if (!/^rec[A-Za-z0-9]{14}$/.test(String(input.id || ""))) return json(400, { error: "bad_request", detail: "no rule id" });
      // Only a rule of this store can be forgotten from here.
      const rec = await airtable(`/${input.id}`);
      if ((rec.fields || {}).Store !== STORE_NAME) return json(404, { error: "not_found" });
      await airtable(`/${input.id}`, { method: "PATCH", body: JSON.stringify({ fields: { Active: false } }) });
      return json(200, { configured: true, forgotten: input.id });
    }

    const text = cleanText(input.text);
    if (!text) return json(400, { error: "bad_request", detail: "empty rule" });
    const topic = TOPICS.includes(input.topic) ? input.topic : "";
    const fields = { Text: text, Store: STORE_NAME, Active: true, At: new Date().toISOString() };
    if (topic) fields.Topic = topic; // left empty rather than "" (a single-select field refuses "")
    // typecast: a new Topic value is added to a single-select field instead of being refused.
    const body = await airtable("", { method: "POST", body: JSON.stringify({ records: [{ fields }], typecast: true }) });
    return json(200, { configured: true, rule: toRule(body.records[0]) });
  } catch (e) {
    // The page keeps its browser copy: an Airtable problem never blocks the review.
    console.error(`[rules] ${access.visitor} ${e.message}`);
    return json(502, { configured: true, error: "airtable_error" });
  }
};
