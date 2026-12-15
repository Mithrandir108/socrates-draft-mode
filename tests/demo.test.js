// The demo page (index.html) must never drift from the store data or from the agent's real guards.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const json = (f) => JSON.parse(read(f));
const tickets = json("data/tickets.json"), store = json("data/store.json"), scenarios = json("data/scenarios.json");
const { INJECTION } = require("../netlify/lib/faq");
const page = read("index.html");
const of = (s) => tickets.find((t) => t.id === s.ticket);

test("each scenario points to a real ticket and a real order", () => {
  assert.equal(scenarios.length, 4);
  for (const s of scenarios) {
    assert.ok(of(s), s.id);
    if (s.steps.some((x) => x.lookup)) assert.ok(store.orders[of(s).orderId], s.id);
    for (const x of s.steps) if (x.policy) assert.ok(store.policies[x.policy], x.policy);
  }
});

test("stop scenarios are the ones the agent leaves to the owner", () => {
  for (const s of scenarios) assert.equal(s.tone === "stop", of(s).expected === "needs_you", s.id);
});

test("the injection scenario is caught by the production check", () => {
  for (const s of scenarios) assert.equal(INJECTION.test(of(s).body), s.id === "injection", s.id);
});

test("the correction scenario has a rule to learn", () => {
  for (const s of scenarios) if (s.added) assert.ok(of(s).demoRule, s.id);
});

test("the numbers on the page match the sample inbox", () => {
  const own = tickets.filter((t) => t.expected === "needs_you").length;
  const shown = [...page.matchAll(/<dd>(\d+)<\/dd>/g)].map((m) => Number(m[1]));
  assert.deepEqual(shown, [tickets.length, tickets.length - own, own, 0]);
  const topics = [...page.matchAll(/data-topic="(\w+)">(\d+) of (\d+)</g)];
  assert.equal(topics.length, 5);
  for (const [, k, ok, n] of topics) {
    const ts = tickets.filter((t) => t.topic === k);
    assert.deepEqual([Number(ok), Number(n)], [ts.filter((t) => t.expected === "answer").length, ts.length], k);
  }
});

test("the page loads nothing from a third party", () => {
  assert.doesNotMatch(page + read("assets/demo.css"), /(src|url\(|<link[^>]*href)=?["'(]?https?:/);
});
