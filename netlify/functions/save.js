// Optional: logs events (approve, edit, rule, handover) to Airtable for measurement.
// The visitor's name comes from their access code (checked here, never trusted from the page).
const { checkAccess } = require("../lib/access");

exports.handler = async (event) => {
  const { AIRTABLE_TOKEN, AIRTABLE_BASE, AIRTABLE_TABLE = "Events" } = process.env;
  const access = checkAccess(event);
  if (!access.ok) return { statusCode: 401, body: "{}" };
  if (!AIRTABLE_TOKEN || !AIRTABLE_BASE) return { statusCode: 200, body: JSON.stringify({ saved: false }) };

  let e;
  try { e = JSON.parse(event.body || "{}"); } catch { return { statusCode: 400, body: "{}" }; }
  const res = await fetch(`https://api.airtable.com/v0/${AIRTABLE_BASE}/${encodeURIComponent(AIRTABLE_TABLE)}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${AIRTABLE_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ records: [{ fields: {
      Type: e.type || "", Ticket: e.ticketId || "", Topic: e.topic || "", Detail: e.detail || "", At: e.at || "",
      Visitor: access.visitor,
    } }] }),
  });
  return { statusCode: 200, body: JSON.stringify({ saved: res.ok }) };
};
