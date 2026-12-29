// The sync API (worker/src/worker.js) on the fake D1, with sign-in stubbed. Run: node tests/worker-api.test.mjs
import assert from "node:assert/strict";
import { realWorker, summary, test } from "./helpers.mjs";

const { worker, newEnv } = await realWorker();
const DAY = 24 * 3600 * 1000;
const spend = (id, updatedAt = 100, extra = {}) => ({ id, vendor: "V", amount: 1, currency: "HKD", date: "2026-10-01", category: "餐飲", createdAt: 1, updatedAt, ...extra });

async function setup() {
  const env = await newEnv();
  const call = async (path, { method = "GET", body, user } = {}) => {
    const res = await worker.fetch(new Request("https://x.test" + path, { method, headers: user ? { cookie: `user=${user}` } : {}, body: typeof body === "string" ? body : body && JSON.stringify(body) }), env);
    return { status: res.status, headers: res.headers, data: await res.json() };
  };
  const signIn = (user) => call("/api/auth/verify", { method: "POST", body: { email: user, code: "good" } });
  await signIn("ann"); await signIn("bob");
  const push = (user, ...records) => call("/api/sync", { method: "PUT", user, body: { records } });
  const pull = async (user, since = 0) => (await call(`/api/sync?since=${since}`, { user })).data;
  const setTrial = (user, at) => env.DB.prepare("UPDATE users SET trial_ends_at = ? WHERE id = ?").bind(at, user).run();
  return { env, call, signIn, push, pull, setTrial };
}

await test("sync and account need a session", async () => {
  const { call } = await setup();
  assert.equal((await call("/api/sync")).status, 401);
  assert.equal((await call("/api/sync", { method: "PUT", body: { records: [] } })).status, 401);
  assert.equal((await call("/api/auth/me")).status, 401);
});
await test("one user never sees or overwrites another user's records, even with the same id", async () => {
  const { push, pull } = await setup();
  await push("ann", spend("same", 100, { vendor: "Ann's" }));
  assert.deepEqual((await pull("bob")).records, []);
  assert.equal((await push("bob", spend("same", 200, { vendor: "Bob's" }))).data.accepted, 1);
  assert.deepEqual((await pull("ann")).records.map((r) => r.data.vendor), ["Ann's"]);
  assert.deepEqual((await pull("bob")).records.map((r) => r.data.vendor), ["Bob's"]);
});
await test("the first sign-in starts a 90-day trial, later ones do not restart it", async () => {
  const { call, signIn, setTrial } = await setup();
  const { data } = await call("/api/auth/me", { user: "ann" });
  assert.equal(data.plan, "trial");
  assert.ok(Math.abs(data.trialEndsAt - Date.now() - 90 * DAY) < 60000);
  await setTrial("ann", 12345);
  await signIn("ann");
  await call("/api/auth/verify-link", { method: "POST", body: { token: "a-link" } });
  assert.deepEqual((await call("/api/auth/me", { user: "ann" })).data, { email: "ann@example.com", trialEndsAt: 12345, plan: "free" });
});
await test("after the trial sync is refused both ways and nothing is lost", async () => {
  const { call, push, pull, setTrial } = await setup();
  await push("ann", spend("a"));
  await setTrial("ann", Date.now() - 1);
  assert.equal((await call("/api/sync", { user: "ann" })).status, 403);
  assert.equal((await push("ann", spend("b"))).status, 403);
  await setTrial("ann", Date.now() + DAY);
  assert.deepEqual((await pull("ann")).records.map((r) => r.recordId), ["a"]);
});
await test("only a newer version is stored; a repeated or old one is skipped", async () => {
  const { push, pull } = await setup();
  await push("ann", spend("a", 100, { amount: 1 }));
  const { data } = await push("ann", spend("a", 100, { amount: 2 }), spend("a", 50, { amount: 3 }), spend("a", 200, { amount: 4 }));
  assert.deepEqual([data.accepted, data.skipped], [1, 2]);
  assert.deepEqual((await pull("ann")).records.map((r) => r.data.amount), [1, 4]);
});
await test("a delete is a new version, and an older edit cannot bring the record back", async () => {
  const { push, pull } = await setup();
  await push("ann", spend("a", 100));
  await push("ann", { id: "a", updatedAt: 200, deleted: true });
  assert.equal((await push("ann", spend("a", 150))).data.skipped, 1);
  assert.deepEqual((await pull("ann")).records.map((r) => [r.recordId, r.deleted]), [["a", false], ["a", true]]);
});
await test("a pull from the cursor returns only what is new; a bad cursor reads from the start", async () => {
  const { push, pull } = await setup();
  await push("ann", spend("a"));
  const { cursor } = await pull("ann");
  assert.deepEqual((await pull("ann", cursor)).records, []);
  await push("ann", spend("b"));
  assert.deepEqual((await pull("ann", cursor)).records.map((r) => r.recordId), ["b"]);
  for (const bad of ["x", "-5"]) assert.equal((await pull("ann", bad)).records.length, 2);
});
await test("a malformed record is rejected by id and the good ones beside it are stored", async () => {
  const { push, pull } = await setup();
  const bad = {
    amount: { amount: "12" }, noAmount: { amount: null }, date: { date: "1/10/2026" }, vendor: { vendor: "x".repeat(201) }, currency: { currency: "" },
    category: { category: 5 }, note: { note: "x".repeat(501) }, source: { source: "x".repeat(21) }, createdAt: { createdAt: 0 }, updatedAt: { updatedAt: -1 },
  };
  const { data } = await push("ann", spend("good"), ...Object.entries(bad).map(([id, extra]) => spend(id, 100, extra)), null, spend("x".repeat(101)));
  assert.deepEqual(data.rejected, [...Object.keys(bad), null, "x".repeat(101)]);
  assert.deepEqual((await pull("ann")).records.map((r) => r.recordId), ["good"]);
});
await test("fields the app does not know are not stored", async () => {
  const { push, pull } = await setup();
  await push("ann", spend("a", 100, { user_id: "bob", extra: 1 }));
  const { data } = (await pull("ann")).records[0];
  assert.ok(!("user_id" in data) && !("extra" in data));
  assert.deepEqual([data.note, data.source], ["", "manual"]);
});
await test("SQL in a field is only text", async () => {
  const { push, pull } = await setup();
  const id = "'); DROP TABLE spends; --";
  await push("ann", spend(id));
  assert.equal((await pull("ann")).records[0].recordId, id);
});
await test("a body that is not a record list is 400, more than 500 records is 413", async () => {
  const { call, push } = await setup();
  for (const body of ["not json", {}, { records: "x" }]) assert.equal((await call("/api/sync", { method: "PUT", user: "ann", body })).status, 400);
  assert.equal((await push("ann", ...Array.from({ length: 501 }, (_, i) => spend(`r${i}`)))).status, 413);
  assert.equal((await push("ann", ...Array.from({ length: 500 }, (_, i) => spend(`r${i}`)))).data.accepted, 500);
});
await test("each sign-in failure has its own status", async () => {
  const { call } = await setup();
  const post = async (path, body) => (await call("/api/auth/" + path, { method: "POST", body })).status;
  for (const [result, status] of Object.entries({ ok: 200, "invalid-email": 400, "rate-limited": 429, "not-configured": 500, "send-failed": 502, throw: 500 })) {
    assert.equal(await post("request", { email: result }), status, result);
  }
  assert.equal(await post("request", {}), 400);
  assert.equal(await post("verify", { email: "ann" }), 400);
  assert.equal(await post("verify", { email: "ann", code: "invalid-code" }), 401);
  assert.equal(await post("verify", { email: "ann", code: "too-many-attempts" }), 429);
  assert.equal(await post("verify-link", {}), 400);
  assert.equal(await post("verify-link", { token: "wrong" }), 401);
});
await test("answers are never cached, and an unknown API path is 404", async () => {
  const { call } = await setup();
  assert.equal((await call("/api/auth/me", { user: "ann" })).headers.get("cache-control"), "no-store");
  assert.equal((await call("/api/nope")).status, 404);
  assert.equal((await call("/api/sync", { method: "DELETE", user: "ann" })).status, 404);
});
summary();
