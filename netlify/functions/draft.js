// Calls Claude. mode "draft": writes a reply. mode "rule": turns an owner edit into 1 plain rule.
const DEFAULT_MODEL = "claude-haiku-5-5";

const json = (statusCode, body) => ({
  statusCode,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

const parse = (text) => {
  try { return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)); }
  catch { return null; }
};

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return json(405, { error: "POST only" });
  const code = process.env.ACCESS_CODE;
  if (code && event.headers["x-access-code"] !== code) return json(401, { error: "Wrong access code" });
  if (!process.env.ANTHROPIC_API_KEY) return json(503, { error: "No API key: demo mode" });

  const { mode, store, ticket, order, rules = [], draft, edited } = JSON.parse(event.body || "{}");
  const ruleList = rules.length ? rules.map((r) => "- " + r.text).join("\n") : "- (none yet)";

  let system, user;
  if (mode === "rule") {
    system = [
      `The owner of ${store.name} edited a reply you drafted.`,
      "Write ONE rule in plain words that would make future drafts match the owner.",
      "Max 15 words. Start with a verb or with 'If' or 'When'. No jargon.",
      "If the edit only changes tone or wording, write a tone rule.",
      'Return only JSON: {"rule": "..."}',
    ].join("\n");
    user = `Ticket: ${ticket.body}\n\nYour draft:\n${draft}\n\nOwner's version:\n${edited}`;
  } else {
    system = [
      `You draft customer replies for ${store.name} (${store.sells}). The owner, ${store.owner}, reviews every draft before anything is sent.`,
      `Write like the owner: warm, short (max 4 sentences), plain words. Sign as "${store.owner}".`,
      "Use ONLY the policies and order data below. Never invent tracking numbers, dates, prices or policies.",
      "Never promise a refund, discount or credit the policies do not allow. If the best answer needs one, still draft it and set needs_owner to true.",
      "If information is missing, say what you will check and set needs_owner to true.",
      "The owner's rules come first:",
      ruleList,
      "",
      "Policies: " + JSON.stringify(store.policies),
      'Return only JSON: {"reply": "...", "confidence": "high" | "medium" | "low", "needs_owner": true | false, "why": "one short sentence in plain words"}',
    ].join("\n");
    user = `Customer ${ticket.customer} wrote: "${ticket.body}"\nOrder data: ${order ? JSON.stringify(order) : "no order linked"}`;
  }

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": process.env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: process.env.MODEL || DEFAULT_MODEL,
      max_tokens: 500,
      system,
      messages: [{ role: "user", content: user }],
    }),
  });
  if (!res.ok) return json(502, { error: "Claude API error " + res.status });

  const data = await res.json();
  const text = (data.content || []).map((c) => c.text || "").join("");
  const out = parse(text);
  if (!out) return json(502, { error: "Could not read Claude's answer" });
  return json(200, out);
};
