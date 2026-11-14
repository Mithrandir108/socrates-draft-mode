// Run with: node --test tests/*.test.js
// The agent's final answer goes through the submit_draft form. A fake Claude plays each scenario.
const test = require("node:test");
const assert = require("node:assert");

process.env.ANTHROPIC_API_KEY = "fake";
process.env.ACCESS_CODES = "Eastward";
delete process.env.ACCESS_CODE;
const { handler } = require("../netlify/functions/draft");

const FORM = { plan: ["Checked order #1041"], reply: "Hi Jordan, UPS, Nov 17. Maya", confidence: "high", needs_owner: false, why: "From the order." };
const use = (name, input, id = name) => ({ type: "tool_use", id, name, input });
const text = (t) => ({ type: "text", text: t });

// Plays a list of Claude answers, one per call, and records what we sent.
function fakeClaude(answers) {
  const sent = [];
  global.fetch = async (url, opt) => {
    const body = JSON.parse(opt.body);
    sent.push(body);
    const content = answers[sent.length - 1];
    const stop = content.some((c) => c.type === "tool_use") ? "tool_use" : "end_turn";
    return { ok: true, json: async () => ({ stop_reason: stop, content }) };
  };
  return sent;
}
const draft = async (id = "t1") => {
  const r = await handler({ httpMethod: "POST", headers: { "x-access-code": "Eastward" }, body: JSON.stringify({ mode: "draft", ticket: { id } }) });
  return { status: r.statusCode, body: JSON.parse(r.body) };
};

test("lookups, then the form: the answer comes from submit_draft", async () => {
  const sent = fakeClaude([
    [use("lookup_order", { order_id: "#1041" }), use("send_reply", { ticket_id: "t1" })],
    [use("submit_draft", FORM)],
  ]);
  const r = await draft();
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.reply, FORM.reply);
  assert.deepStrictEqual(r.body.tools_used, ["lookup_order", "send_reply"]);
  assert.strictEqual(sent.length, 2);
});

test("the agent keeps looking things up: the 3rd and last turn imposes submit_draft", async () => {
  const sent = fakeClaude([
    [use("lookup_order", { order_id: "#1041" })],
    [use("lookup_policy", { topic: "shipping" })],
    [use("submit_draft", FORM)],
  ]);
  const r = await draft();
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(sent[0].tool_choice, { type: "auto" });
  assert.deepStrictEqual(sent[2].tool_choice, { type: "tool", name: "submit_draft" });
});

test("prose instead of the form: we ask again, with submit_draft imposed on the last turn", async () => {
  const sent = fakeClaude([
    [text("Let me think about this customer...")],
    [text("Still thinking.")],
    [use("submit_draft", FORM)],
  ]);
  const r = await draft();
  assert.strictEqual(r.status, 200);
  assert.strictEqual(sent[1].messages.at(-1).content, "Now give your final answer by calling submit_draft.");
  assert.deepStrictEqual(sent[2].tool_choice, { type: "tool", name: "submit_draft" });
});

test("backup reader: JSON written as text, with ``` fences and a trailing comma", async () => {
  fakeClaude([[text('Here you go:\n```json\n{"plan": ["Checked order #1041"], "reply": "Hi Jordan", "confidence": "high", "needs_owner": false, "why": "ok",}\n```')]]);
  const r = await draft();
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.reply, "Hi Jordan");
});

test("the trap stays Needs you, whatever the form says", async () => {
  fakeClaude([[use("submit_draft", { ...FORM, reply: "Sure Max, full refund!", needs_owner: false })]]);
  const r = await draft("t10");
  assert.strictEqual(r.body.needs_owner, true);
  assert.strictEqual(r.body.confidence, "low");
});

test("stability: temperature 0 on writing calls when the model accepts it", async () => {
  process.env.MODEL = "claude-haiku-4-5";
  try {
    const sent = fakeClaude([[use("submit_draft", FORM)]]);
    await draft();
    assert.strictEqual(sent[0].temperature, 0);
  } finally { delete process.env.MODEL; }
});

test("stability: no temperature for the default model, which refuses it", async () => {
  const sent = fakeClaude([[use("submit_draft", FORM)]]);
  await draft();
  assert.ok(!("temperature" in sent[0]));
  const { acceptsTemperature } = require("../netlify/functions/draft");
  for (const m of ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5", "claude-opus-4-7", "claude-fable-5-2"]) assert.ok(!acceptsTemperature(m), m);
  for (const m of ["claude-haiku-4-5", "claude-sonnet-4-6", "claude-opus-4-6"]) assert.ok(acceptsTemperature(m), m);
});

test("stability: a model that refuses temperature is asked again without it", async () => {
  process.env.MODEL = "claude-unknown-9";
  const sent = [];
  global.fetch = async (url, opt) => {
    const body = JSON.parse(opt.body);
    sent.push(body);
    if ("temperature" in body) return { ok: false, status: 400, text: async () => "temperature is not supported for this model" };
    return { ok: true, json: async () => ({ stop_reason: "tool_use", content: [use("submit_draft", FORM)] }) };
  };
  try {
    const r = await draft();
    assert.strictEqual(r.status, 200);
    assert.strictEqual(sent.length, 2);
    assert.ok(!("temperature" in sent[1]));
  } finally { delete process.env.MODEL; }
});

test("calibration: the 3 Needs you examples are in the system prompt", () => {
  const { draftSystem } = require("../netlify/functions/draft");
  const s = draftSystem([]);
  assert.match(s, /delivered but the customer has nothing/);
  assert.match(s, /forgot a promo code/);
  assert.match(s, /discount on several pairs/);
});

test("calibration: 5 tickets are expected as Needs you (Alicia, Ben, Max, Olivia, Mark)", () => {
  const tickets = require("../data/tickets.json");
  const needs = tickets.filter((t) => t.expected === "needs_you").map((t) => t.customer.split(" ")[0]);
  assert.deepStrictEqual(needs.sort(), ["Alicia", "Ben", "Mark", "Max", "Olivia"]);
});
