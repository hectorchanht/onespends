// What the README and the comments claim must be true of the code. Run: node tests/docs-truth.test.mjs
// known(): a defect that is recorded but not fixed yet. It passes while the defect is there and fails once
// it is fixed, so whoever fixes it changes known() to test() and the rule holds from then on.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";

const at = (f) => new URL("../" + f, import.meta.url);
const read = (f) => readFileSync(at(f), "utf8");
let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`ok - ${name}`); }
  catch (e) { console.error(`FAIL - ${name}\n  ${e.message}`); process.exitCode = 1; }
}
const known = (name, fn) => test(`known defect: ${name}`, async () => {
  try { await fn(); } catch (e) { if (e instanceof assert.AssertionError) return; throw e; }
  assert.fail("this is fixed now: change known() to test()");
});

const READMES = ["README.md", "README.en.md"];
const GONE = "worker/ARCHITECTURE.md"; // removed in 6f0ae4c; dawn-gate refuses it
const missing = (f) => [...read(f).matchAll(/`([^`\s]+(?:\.\w+|\/))`/g)].map((m) => m[1]).filter((p) => !existsSync(at(p)));

await test("every file the README names exists", () => {
  for (const f of READMES) {
    assert.ok(read(f).includes("`worker/schema.sql`"), `${f}: the scan has paths to check`);
    assert.deepEqual(missing(f).filter((p) => p !== GONE), [], f);
  }
});
await known(`the README points to ${GONE}, which is gone`, () => {
  for (const f of READMES) assert.ok(!missing(f).includes(GONE), f);
});

// Paths of one old machine: a script that has one runs nowhere else.
const MACHINE = /\/home\/hatch\/|\/opt\/muse\//;
const OLD = ["worker/test/e2e-live-continue.py", "worker/test/e2e-live.py", "worker/tools/d1-sql.py", "worker/tools/deploy-worker.py"];
const tied = execFileSync("git", ["ls-files", "*.js", "*.mjs", "*.py", "*.html", "*.yml"], { cwd: at("."), encoding: "utf8" })
  .trim().split("\n").filter((f) => !f.startsWith("vendor/") && f !== "tests/docs-truth.test.mjs" && existsSync(at(f)) && MACHINE.test(read(f)));
await test("no other script depends on one machine's folders", () => assert.deepEqual(tied.filter((f) => !OLD.includes(f)), []));
await known("the worker deploy and live-test scripts only run on one old machine", () => assert.deepEqual(tied, []));

await known("the analytics comment promises an opt-out that no page offers", () => {
  const pages = ["index.html", "app.html", "guides.html", "tour.html", "value.html", "js/app.js"].map(read).join("\n");
  assert.ok(!pages.includes("opt-out in footer/settings") || /DA\.setOptOut\((?!true\/false)/.test(pages));
});

// The real Worker on the fake D1, with sign-in stubbed: a new device pulls the way js/sync.js does.
const auth = "data:text/javascript," + encodeURIComponent(`
  export const defineAuth = (c) => c, createD1Store = () => ({}), ensureAuthSchema = async () => {}, getSessionUser = async () => ({ id: "u1", email: "a@example.com" });
  export const requestMagicLink = 0, verifyMagicToken = 0, verifyCode = 0, destroySession = 0, sessionCookie = 0, requestIp = 0;`);
registerHooks({ resolve: (s, c, next) => (s === "@dawn-studio/auth" ? { url: auth, shortCircuit: true } : next(s, c)) });
const { default: worker } = await import("../worker/src/worker.js");
const { makeFakeD1 } = await import("../worker/test/fake-d1.mjs");

async function pullAll(count) {
  const env = { DB: makeFakeD1() };
  const api = async (path, init) => {
    const res = await worker.fetch(new Request("https://x.test/api/sync" + path, init), env);
    if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
    return res.json();
  };
  await env.DB.prepare("INSERT INTO users (id, email, trial_ends_at) VALUES (?, ?, ?)").bind("u1", "a@example.com", Date.now() + 1e9).run();
  for (let i = 0; i < count; i += 500) {
    const records = Array.from({ length: Math.min(500, count - i) }, (_, k) => ({
      id: `r${i + k}`, vendor: "v", amount: 1, currency: "HKD", date: "2026-01-01", category: "x", createdAt: 1, updatedAt: 1 }));
    await api("", { method: "PUT", body: JSON.stringify({ records }) });
  }
  const got = new Set();
  for (let cursor = 0, guard = 0; guard < 10; guard++) {
    const page = await api(`?since=${cursor}`);
    for (const r of page.records) got.add(r.recordId);
    if (!page.records.length || page.cursor === cursor) break;
    cursor = page.cursor;
  }
  return got.size;
}
await test("a new device pulls every record: 1,500", async () => assert.equal(await pullAll(1500), 1500));
await known("a new device misses every version past the first 2,000", async () => assert.equal(await pullAll(2500), 2500));

console.log(`${passed} passed`);
