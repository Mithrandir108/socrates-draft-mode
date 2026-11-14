// Optional: logs events (approve, edit, rule, handover) to Airtable for measurement.
exports.handler = async (event) => {
  const { AIRTABLE_TOKEN, AIRTABLE_BASE, AIRTABLE_TABLE = "Events", ACCESS_CODE } = process.env;
  if (ACCESS_CODE && event.headers["x-access-code"] !== ACCESS_CODE) return { statusCode: 401, body: "{}" };
  if (!AIRTABLE_TOKEN || !AIRTABLE_BASE) return { statusCode: 200, body: JSON.stringify({ saved: false }) };

  const e = JSON.parse(event.body || "{}");
  const res = await fetch(`https://api.airtable.com/v0/${AIRTABLE_BASE}/${encodeURIComponent(AIRTABLE_TABLE)}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${AIRTABLE_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ records: [{ fields: {
      Type: e.type || "", Ticket: e.ticketId || "", Topic: e.topic || "", Detail: e.detail || "", At: e.at || "",
    } }] }),
  });
  return { statusCode: 200, body: JSON.stringify({ saved: res.ok }) };
};
