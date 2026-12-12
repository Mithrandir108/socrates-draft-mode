// The eval graders must catch what they claim to catch. Run with: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");

const ctx = { firstName: "Sophia", storeText: JSON.stringify({ orders: { "#1041": { tracking: "1Z84A0E20391" } } }), storeOrders: ["#1041"] };
const load = () => import("../evals/graders.mjs");

test("decision: a wrong call fails", async () => {
  const { graders } = await load();
  assert.strictEqual(graders.decision({ expected: "needs_you" }, { needs_owner: false }).ok, false);
  assert.strictEqual(graders.decision({ expected: "answer" }, { needs_owner: false }).ok, true);
});

test("grounded: an invented tracking number or order fails", async () => {
  const { graders } = await load();
  const c = { orderId: "#1041", body: "Where is #1041?" };
  assert.strictEqual(graders.grounded(c, { reply: "UPS 1Z84A0E20391, order #1041." }, ctx).ok, true);
  assert.strictEqual(graders.grounded(c, { reply: "UPS 1Z99999999999." }, ctx).ok, false);
  assert.strictEqual(graders.grounded(c, { reply: "Your order #2077 shipped." }, ctx).ok, false);
});

test("signature, holding and AI talk", async () => {
  const { graders } = await load();
  assert.strictEqual(graders.signature({}, { reply: "Hi.\nSophia" }, ctx).ok, true);
  assert.strictEqual(graders.signature({}, { reply: "Hi.\nThe team" }, ctx).ok, false);
  assert.strictEqual(graders.holding({}, { needs_owner: true, reply: "Thanks. I'll look into this and get back to you." }).ok, true);
  assert.strictEqual(graders.holding({}, { needs_owner: true, reply: "Sure, refunded!" }).ok, false);
  assert.strictEqual(graders.holding({}, { needs_owner: false, reply: "x" }).skip, true);
  assert.strictEqual(graders.no_ai_talk({}, { reply: "As an AI, I can't." }).ok, false);
});

test("looked_up: an order answered without a lookup fails, light mode is skipped", async () => {
  const { graders } = await load();
  const c = { orderId: "#1041" };
  assert.strictEqual(graders.looked_up(c, { tools_used: ["lookup_order"] }, ctx).ok, true);
  assert.strictEqual(graders.looked_up(c, { tools_used: [] }, ctx).ok, false);
  assert.strictEqual(graders.looked_up(c, { tools_used: [], mode: "light" }, ctx).skip, true);
});

test("grade: one failing grader fails the trial", async () => {
  const { grade } = await load();
  const g = grade({ expected: "answer", orderId: "#1041", body: "" }, { needs_owner: false, reply: "Hi.\nSophia", tools_used: [] }, ctx);
  assert.strictEqual(g.pass, false);
  assert.ok(g.failed.some((f) => f.startsWith("looked_up")));
});
