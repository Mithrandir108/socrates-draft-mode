// Run with: node --test tests/*.test.js
// Long-term memory: the rules function talks to a fake Airtable.
const test = require("node:test");
const assert = require("node:assert");

process.env.ACCESS_CODES = "Eastward";
delete process.env.ACCESS_CODE;
const { handler } = require("../netlify/functions/rules");
const STORE = require("../data/store.json").name;

const AIRTABLE = { AIRTABLE_TOKEN: "pat-fake", AIRTABLE_BASE: "appFAKE", AIRTABLE_RULES_TABLE: "Rules" };
const configure = (on) => Object.keys(AIRTABLE).forEach((k) => (on ? (process.env[k] = AIRTABLE[k]) : delete process.env[k]));
const call = async (method, body, code = "Eastward") => {
  const r = await handler({ httpMethod: method, headers: { "x-access-code": code }, body: body ? JSON.stringify(body) : "" });
  return { status: r.statusCode, body: JSON.parse(r.body) };
};
// Plays Airtable answers, one per call, and records what we sent.
function fakeAirtable(answers) {
  const sent = [];
  global.fetch = async (url, opt = {}) => {
    sent.push({ url, method: opt.method || "GET", body: opt.body ? JSON.parse(opt.body) : null });
    const a = answers[sent.length - 1] || {};
    return { ok: (a.status || 200) < 400, status: a.status || 200, json: async () => a.body || {} };
  };
  return sent;
}

test("no Airtable variables: 'not configured', no call made, no error", async () => {
  configure(false);
  const sent = fakeAirtable([]);
  for (const [m, b] of [["GET"], ["POST", { text: "Be warm", topic: "wismo" }]]) {
    const r = await call(m, b);
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.body, { configured: false, reason: "not configured" });
  }
  assert.strictEqual(sent.length, 0);
});

test("wrong code: refused before anything else", async () => {
  configure(true);
  const r = await call("GET", null, "nope");
  assert.strictEqual(r.status, 401);
});

test("GET: active rules of this store only", async () => {
  configure(true);
  const sent = fakeAirtable([{ body: { records: [{ id: "recAAAAAAAAAAAAA1", fields: { Text: "Offer a free resend after 24 hours.", Topic: "wismo", At: "2026-11-14" } }] } }]);
  const r = await call("GET");
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(r.body.rules, [{ id: "recAAAAAAAAAAAAA1", text: "Offer a free resend after 24 hours.", topic: "wismo", at: "2026-11-14" }]);
  const formula = decodeURIComponent(new URL(sent[0].url).searchParams.get("filterByFormula"));
  assert.strictEqual(formula, `AND({Active}, {Store} = '${STORE.replace(/'/g, "\\'")}')`);
  assert.match(sent[0].url, /appFAKE\/Rules\?/);
});

test("POST: adds a rule with Text, Topic, Store, Active, At (one clean line)", async () => {
  configure(true);
  const sent = fakeAirtable([{ body: { records: [{ id: "recBBBBBBBBBBBBB2", fields: { Text: "Be warm.", Topic: "wismo" } }] } }]);
  const r = await call("POST", { text: "  Be\nwarm.  ", topic: "wismo" });
  assert.strictEqual(r.body.rule.id, "recBBBBBBBBBBBBB2");
  const f = sent[0].body.records[0].fields;
  assert.strictEqual(f.Text, "Be warm.");
  assert.strictEqual(f.Topic, "wismo");
  assert.strictEqual(f.Store, STORE);
  assert.strictEqual(f.Active, true);
  assert.ok(!Number.isNaN(Date.parse(f.At)));
});

test("POST forget: Active = false, only for a rule of this store", async () => {
  configure(true);
  let sent = fakeAirtable([{ body: { id: "recCCCCCCCCCCCCC3", fields: { Store: STORE } } }, { body: {} }]);
  let r = await call("POST", { action: "forget", id: "recCCCCCCCCCCCCC3" });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(sent[1].method, "PATCH");
  assert.deepStrictEqual(sent[1].body, { fields: { Active: false } });

  sent = fakeAirtable([{ body: { id: "recDDDDDDDDDDDDD4", fields: { Store: "Another shop" } } }]);
  r = await call("POST", { action: "forget", id: "recDDDDDDDDDDDDD4" });
  assert.strictEqual(r.status, 404);
  assert.strictEqual(sent.length, 1);

  r = await call("POST", { action: "forget", id: "../../evil" });
  assert.strictEqual(r.status, 400);
});

test("Airtable fails: a short error, the page keeps its browser copy", async () => {
  configure(true);
  fakeAirtable([{ status: 422, body: { error: { type: "UNKNOWN_FIELD_NAME" } } }]);
  const r = await call("POST", { text: "Be warm.", topic: "wismo" });
  assert.strictEqual(r.status, 502);
  assert.strictEqual(r.body.error, "airtable_error");
  configure(false);
});
