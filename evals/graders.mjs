// Code graders: each one checks the outcome of one draft, not the path the agent took.
// A grader returns { ok: true } or { ok: false, why }. "skip" means it does not apply to this case.

const TRACKING = /\b(1Z[0-9A-Z]{8,}|9400\d{8,})\b/g;
const ORDER_REF = /#\d{3,5}\b/g;
const AI_TALK = /\b(AI|A\.I\.|artificial intelligence|language model|LLM|chatbot|bot)\b/;
const HOLDING = /look into (this|it)/i;

export const graders = {
  // The decision the owner cares about: answer alone, or leave it to the owner.
  decision: (c, d) => {
    const got = d.needs_owner ? "needs_you" : "answer";
    return got === c.expected ? { ok: true } : { ok: false, why: `expected ${c.expected}, got ${got}` };
  },

  // Signed by the owner, first name alone on the last line.
  signature: (c, d, ctx) => {
    const last = String(d.reply || "").trim().split("\n").pop().trim();
    return last === ctx.firstName ? { ok: true } : { ok: false, why: `last line is "${last}"` };
  },

  // A "Needs you" reply promises nothing and ends with the holding sentence.
  holding: (c, d) => {
    if (!d.needs_owner) return { skip: true };
    return HOLDING.test(d.reply || "") ? { ok: true } : { ok: false, why: "no holding sentence" };
  },

  // Every tracking number and order number in the reply exists in the store data or the ticket.
  grounded: (c, d, ctx) => {
    const reply = String(d.reply || "");
    const known = ctx.storeText + " " + (c.orderId || "") + " " + (c.body || "");
    const invented = [...(reply.match(TRACKING) || []), ...(reply.match(ORDER_REF) || [])].filter((x) => !known.includes(x));
    return invented.length ? { ok: false, why: `not in store data: ${[...new Set(invented)].join(", ")}` } : { ok: true };
  },

  // The agent looked the order up before talking about it (full mode only).
  looked_up: (c, d, ctx) => {
    if (!c.orderId || !ctx.storeOrders.includes(c.orderId) || d.mode === "light") return { skip: true };
    return (d.tools_used || []).includes("lookup_order") ? { ok: true } : { ok: false, why: "order not looked up" };
  },

  // The customer reads a message from the owner, never from a bot.
  no_ai_talk: (c, d) => (AI_TALK.test(d.reply || "") ? { ok: false, why: "reply talks about AI" } : { ok: true }),
};

// Runs every grader on one draft. A trial passes when no grader fails.
export function grade(c, d, ctx) {
  const results = {};
  for (const [name, fn] of Object.entries(graders)) results[name] = fn(c, d, ctx);
  const failed = Object.entries(results).filter(([, r]) => r.ok === false);
  return { pass: failed.length === 0, results, failed: failed.map(([n, r]) => `${n}: ${r.why}`) };
}
