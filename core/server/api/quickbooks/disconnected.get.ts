/**
 * GET /api/quickbooks/disconnected — the Disconnect URL registered on the
 * Intuit app (docs/spec-quickbooks.md §4, "What the operator supplies" 5).
 * Intuit sends a person here after they disconnect HOA Connect inside
 * QuickBooks. A plain page, no session and no data: the connection ends in HOA
 * Connect at the next sync, when Intuit refuses the saved token.
 */
export default defineEventHandler((event) => {
  setResponseHeader(event, "content-type", "text/html; charset=utf-8");
  setResponseHeader(event, "cache-control", "no-store");
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>QuickBooks disconnected</title></head>
<body style="font-family: system-ui, sans-serif; max-width: 32rem; margin: 4rem auto; padding: 0 1rem; line-height: 1.5;">
<h1>QuickBooks was disconnected</h1>
<p>HOA Connect can no longer read this QuickBooks company. The connection ends in HOA Connect the next time it checks, and the records already copied stay, read-only.</p>
<p>To connect again, an admin can open Setup &rsaquo; QuickBooks in HOA Connect.</p>
</body>
</html>`;
});
