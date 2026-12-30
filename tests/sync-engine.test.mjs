// js/sync.js and js/db.js in headless Chrome (real IndexedDB and localStorage) against the real Worker,
// with sign-in stubbed. Run: node tests/sync-engine.test.mjs
import { readFileSync } from "node:fs";
import { inChrome, realWorker, summary } from "./helpers.mjs";

const { worker, newEnv } = await realWorker();
// The same address as inside js/, so that the page and sync.js share one db.js.
const version = readFileSync(new URL("../app.html", import.meta.url), "utf8").match(/js\/app\.js\?v=(\d+)/)[1];
let env, puts, fail;
async function onRequest(req, body) {
  const { pathname } = new URL(req.url, "http://x");
  if (pathname === "/device" || pathname === "/device/") return new Response(`<!DOCTYPE html><script type="module">
    import * as db from "/js/db.js?v=${version}"; import * as sync from "/js/sync.js?v=${version}"; import * as seed from "/js/seed.js?v=${version}";
    Object.assign(window, { db, sync, seed, ready: true });</script>`, { headers: { "content-type": "text/html" } });
  if (pathname === "/ctl/reset") { env = await newEnv(); puts = []; fail = 0; return Response.json({}); }
  if (pathname === "/ctl/fail") { fail = Number(body); return Response.json({}); }
  if (pathname === "/ctl/end-trial") { await env.DB.prepare("UPDATE users SET trial_ends_at = 1").run(); return Response.json({}); }
  if (pathname === "/ctl/puts") return Response.json(puts);
  if (!pathname.startsWith("/api/")) return null;
  if (pathname === "/api/sync" && fail) return new Response("down", { status: fail });
  if (pathname === "/api/sync" && req.method === "PUT") puts.push(JSON.parse(body).records.length);
  return worker.fetch(new Request("http://x" + req.url, { method: req.method, headers: { cookie: req.headers.cookie || "" }, body: body || undefined }), env);
}

await inChrome(async (it) => {
  /* global eq, until, sleep */
  const ctl = async (what, body) => (await fetch("/ctl/" + what, { method: "POST", body })).json();
  let frame;
  // A device: its own IndexedDB and localStorage. `wipe` makes it a new one, without it the app was only reopened.
  async function open({ wipe = true, query = "" } = {}) {
    frame?.remove();
    if (wipe) {
      localStorage.clear();
      document.cookie = "user=; Path=/; Max-Age=0";
      for (const name of ["onespends", "onespends-demo"]) {
        await new Promise((res, rej) => { const r = indexedDB.deleteDatabase(name); r.onsuccess = res; r.onerror = r.onblocked = () => rej(new Error("the database is still open")); });
      }
    }
    frame = document.createElement("iframe");
    frame.src = "/device" + query;
    document.body.append(frame);
    await until(() => frame.contentWindow.ready, "device page");
    return frame.contentWindow;
  }
  const settled = (w) => until(() => w.sync.getState().status !== "syncing", "sync to end");
  async function signIn(w, user = "ann") {
    eq((await w.sync.verifyCode(user, "good")).ok, true, "sign-in");
    await settled(w);
  }
  const spend = (id, updatedAt, extra = {}) => ({ id, vendor: "V", amount: 1, currency: "HKD", date: "2026-10-01", category: "餐飲", createdAt: 1, updatedAt, ...extra });
  const otherDevice = async (...records) => { const r = await fetch("/api/sync", { method: "PUT", body: JSON.stringify({ records }) }); eq(r.status, 200, "other device"); };
  const all = async (w) => (await w.db.getAllSpends()).map((r) => `${r.id}:${r.amount}`).sort();
  const server = async () => (await (await fetch("/api/sync?since=0")).json()).records;
  const fresh = async (opts) => { await ctl("reset"); return open(opts); };

  await it("records are stored, changed, deleted and listed newest first", async () => {
    const w = await fresh();
    const a = await w.db.addSpend({ vendor: "A", amount: 1, date: "2026-10-01" });
    await w.db.addManySpends([{ vendor: "B", amount: 2, date: "2026-10-03" }, { vendor: "C", amount: 3, date: "2026-10-02" }]);
    eq((await w.db.getAllSpends()).map((r) => r.vendor), ["B", "C", "A"]);
    await sleep(5);
    const b = await w.db.updateSpend(a.id, { amount: 9 });
    eq([b.vendor, b.amount, b.createdAt, b.updatedAt > a.updatedAt], ["A", 9, a.createdAt, true]);
    await w.db.deleteSpend(a.id);
    eq((await w.db.getAllSpends()).length, 2);
    eq(w.db.getTombstones().map((t) => t.id), [a.id], "a delete is remembered for sync");
  });
  await it("signed out, nothing is sent", async () => {
    const w = await fresh();
    await w.db.addSpend(spend("a", 100));
    await w.sync.syncNow();
    eq(await ctl("puts"), []);
    eq(w.sync.getState().status, "signed-out");
  });
  await it("signing in uploads what is on the device, and a new device gets it", async () => {
    let w = await fresh();
    await w.db.addManySpends([spend("a", 100), spend("b", 100)]);
    await signIn(w);
    eq(w.sync.getState().status, "synced");
    w = await open();
    await signIn(w);
    eq(await all(w), ["a:1", "b:1"]);
  });
  await it("450 records go up in 3 parts, once", async () => {
    let w = await fresh();
    await w.db.addManySpends(Array.from({ length: 450 }, (_, i) => spend(`r${i}`, 100)));
    await signIn(w);
    await w.sync.syncNow();
    eq(await ctl("puts"), [200, 200, 50]);
    w = await open();
    await signIn(w);
    eq((await w.db.getAllSpends()).length, 450);
  });
  await it("another device's newer edit and delete arrive, its older edit does not", async () => {
    const w = await fresh();
    await w.db.addManySpends([spend("a", 100), spend("b", 100), spend("c", 100)]);
    await signIn(w);
    await otherDevice(spend("a", 200, { amount: 5 }), { id: "b", updatedAt: 200, deleted: true }, spend("c", 50, { amount: 7 }));
    await w.sync.syncNow();
    eq(await all(w), ["a:5", "c:1"]);
    await w.sync.syncNow();
    eq((await ctl("puts")).length, 2, "what was pulled is not sent back");
  });
  await it("a delete here reaches the server, then is forgotten here", async () => {
    const w = await fresh();
    await w.db.addSpend(spend("a", 100));
    await signIn(w);
    await w.db.deleteSpend("a");
    await w.sync.syncNow();
    eq((await server()).at(-1).deleted, true);
    eq(w.db.getTombstones(), []);
    eq(await all(w), []);
  });
  await it("when the server is down nothing is lost, and the next sync sends it", async () => {
    const w = await fresh();
    await w.db.addManySpends([spend("a", 100), spend("b", 100)]);
    await signIn(w);
    await w.db.updateSpend("a", { amount: 8 });
    await w.db.deleteSpend("b");
    await ctl("fail", "500");
    await w.sync.syncNow();
    eq(w.sync.getState().status, "error");
    eq([await all(w), w.db.getTombstones().length], [["a:8"], 1]);
    await ctl("fail", "0");
    const w2 = await open({ wipe: false }); // the app was closed in between
    await w2.sync.refreshAccount();
    await w2.sync.syncNow();
    eq(w2.sync.getState().status, "synced");
    eq((await server()).slice(-2).map((r) => [r.recordId, r.deleted]), [["a", false], ["b", true]]);
  });
  await it("the end of the trial pauses sync and leaves the device's records", async () => {
    const w = await fresh();
    await w.db.addSpend(spend("a", 100));
    await signIn(w);
    await ctl("end-trial");
    await w.db.addSpend(spend("b", 100));
    await w.sync.syncNow();
    eq([w.sync.getState().status, w.sync.getState().account.plan], ["trial-ended", "free"]);
    eq(await all(w), ["a:1", "b:1"]);
  });
  await it("signing out keeps the records; another account then gets all of them", async () => {
    const w = await fresh();
    await w.db.addSpend(spend("a", 100));
    await signIn(w);
    await w.sync.logout();
    eq([w.sync.getState().account, await all(w)], [null, ["a:1"]]);
    await signIn(w, "bob");
    eq((await server()).map((r) => r.recordId), ["a"]);
  });
  await it("a sign-in link works once opened and its token leaves the address bar", async () => {
    const w = await fresh({ query: `?token=${"a".repeat(64)}&x=1` });
    eq(await w.sync.handleMagicLinkFromUrl(), true);
    eq(w.location.search, "?x=1");
    eq(w.sync.getState().account.email, "ann@example.com");
    await settled(w);
  });
  await it("a wrong code signs nobody in", async () => {
    const w = await fresh();
    const r = await w.sync.verifyCode("ann", "invalid-code");
    eq([r.ok, r.error, w.sync.getState().account], [false, "invalid-code", null]);
  });
  await it("once started, a change syncs by itself", async () => {
    const w = await fresh();
    await signIn(w);
    w.sync.initSync({});
    await sleep(300);
    await w.db.addSpend(spend("a", 100));
    await until(async () => (await server()).length === 1, "the automatic sync");
  });
  await it("the demo never touches the real records and never syncs", async () => {
    let w = await fresh();
    await w.db.addSpend(spend("real", 100));
    await signIn(w);
    w = await open({ wipe: false, query: "?demo=1" });
    eq(await w.seed.prepareDataSource(), true);
    eq((await w.db.getAllSpends()).every((r) => r.source === "demo"), true);
    await w.sync.refreshAccount();
    await w.sync.syncNow();
    eq((await server()).map((r) => r.recordId), ["real"]);
    w = await open({ wipe: false });
    eq(await w.seed.prepareDataSource(), false);
    eq(await all(w), ["real:1"]);
    eq((await indexedDB.databases()).map((d) => d.name), ["onespends"], "the demo database is removed");
  });

  await it.known("a new device shows records that were deleted (js/sync-core.js planApply)", async () => {
    let w = await fresh();
    await w.db.addManySpends([spend("kept", 100), spend("deleted", 100)]);
    await signIn(w);
    await w.db.deleteSpend("deleted");
    await w.sync.syncNow();
    w = await open();
    await signIn(w);
    eq(await all(w), ["kept:1"]);
  });
  await it.known("a record deleted and then written again elsewhere disappears here (js/sync.js runs deletes last)", async () => {
    const w = await fresh();
    await w.db.addSpend(spend("a", 100));
    await signIn(w);
    await otherDevice({ id: "a", updatedAt: 200, deleted: true }, spend("a", 300, { amount: 3 }));
    await w.sync.syncNow();
    eq(await all(w), ["a:3"]);
  });
  await it.known("a record the server rejects is counted as synced and never sent again", async () => {
    const w = await fresh();
    await w.db.addSpend(spend("long", 100, { vendor: "x".repeat(201) })); // a CSV import has no length limit
    await signIn(w);
    eq((await server()).length, 0);
    const { synced } = JSON.parse(localStorage.getItem("onespends_sync_state"));
    if (synced.long) eq("marked as synced", "not marked as synced");
  });
}, onRequest);
summary();
