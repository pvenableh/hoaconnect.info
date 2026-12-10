/**
 * Give the two 1033 Lenox test accounts a fresh password and record them in
 * .env.test-accounts (gitignored). Run it yourself: it writes to the live
 * Directus in .env.
 *
 *   node --env-file=.env scripts/set-test-passwords.mjs --dry   # look only
 *   node --env-file=.env scripts/set-test-passwords.mjs
 *
 * Only the two addresses below can be changed. Passwords are never printed.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";

const FILE = ".env.test-accounts";
const ACCOUNTS = [
  { key: "TEST_OWNER", email: "contact@huestudios.com" },
  { key: "TEST_TENANT", email: "petervhoffman@gmail.com" },
];

const { DIRECTUS_URL: url, DIRECTUS_STATIC_TOKEN: token } = process.env;
if (!url || !token) throw new Error("DIRECTUS_URL / DIRECTUS_STATIC_TOKEN missing: run with --env-file=.env");
const dry = process.argv.includes("--dry");

async function api(path, init = {}) {
  const res = await fetch(url + path, {
    ...init,
    headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...init.headers },
  });
  if (!res.ok) throw new Error(`${init.method || "GET"} ${path.split("?")[0]} answered ${res.status}`);
  return res.status === 204 ? null : (await res.json()).data;
}

function save(key, value) {
  const text = existsSync(FILE) ? readFileSync(FILE, "utf8") : "";
  const line = `${key}=${value}`;
  const found = new RegExp(`^${key}=.*$`, "m");
  writeFileSync(FILE, found.test(text) ? text.replace(found, () => line) : `${text.replace(/\n?$/, "\n")}${line}\n`, { mode: 0o600 });
  chmodSync(FILE, 0o600);
}

for (const { key, email } of ACCOUNTS) {
  const users = await api(`/users?fields=id,email,status&filter[email][_eq]=${encodeURIComponent(email)}`);
  if (users.length !== 1 || users[0].email !== email) throw new Error(`Expected exactly one user for ${email}`);
  if (dry) {
    console.log(`would set a password for ${email} (${users[0].status})`);
    continue;
  }

  // Meets the reset form's rules: upper, lower, number, 8+.
  const password = `Hc1-${randomBytes(15).toString("base64url")}`;
  await api(`/users/${users[0].id}`, { method: "PATCH", body: JSON.stringify({ password }) });
  save(`${key}_PASSWORD`, password);

  const login = await fetch(`${url}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password, mode: "json" }),
  });
  console.log(`${email}: password set, sign-in check ${login.ok ? "passed" : `FAILED (${login.status})`}`);
}
if (!dry) console.log(`Passwords are in ${FILE}.`);
