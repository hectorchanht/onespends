// What the site serves, hides and keeps for offline use: _routes.json, functions/_middleware.js, sw.js.
// Run: node tests/site-files.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import vm from "node:vm";
import { known, summary, test } from "./helpers.mjs";

const at = (f) => new URL("../" + f, import.meta.url);
const read = (f) => readFileSync(at(f), "utf8");
// Pages bundles the JSON imports of the middleware; Node needs them as modules.
registerHooks({ load: (url, c, next) => (url.endsWith(".json") ? { format: "module", shortCircuit: true, source: "export default " + readFileSync(new URL(url), "utf8") } : next(url, c)) });
const { isPublic, publish } = await import("../functions/_middleware.js");
const tracked = execFileSync("git", ["ls-files"], { cwd: at("."), encoding: "utf8" }).trim().split("\n");

await test("repo-only files are not public", () => {
  const priv = tracked.filter((f) => /^(\.git|tests\/|worker\/|functions\/|scripts\/|README|_routes|dawn-publish)/.test(f));
  assert.ok(priv.length > 20);
  assert.deepEqual(priv.filter((f) => isPublic("/" + f)), []);
});
await test("a hidden path answers 404 with the site's own page and no-store, a public one goes through", async () => {
  const ctx = (path, method = "GET") => ({ request: new Request("https://x.test" + path, { method }), env: { ASSETS: { fetch: async (u) => new Response("page " + u.pathname) } }, next: () => new Response("next") });
  const res = await publish(ctx("/worker/schema.sql"));
  assert.deepEqual([res.status, res.headers.get("cache-control"), await res.text()], [404, "no-store", "page /404"]);
  assert.equal(await (await publish(ctx("/README.md", "HEAD"))).text(), "");
  for (const p of ["/", "/app", "/app.html", "/app/", "/js/app.js"]) assert.equal(await (await publish(ctx(p))).text(), "next", p);
});

// sw.js in a sandbox with an in-memory cache.
function loadWorker(network) {
  const stores = new Map(), on = {};
  const key = (r) => new URL(typeof r === "string" ? r : r.url, "https://x.test/").href;
  const find = (m, r, o) => { const bare = (u) => (o?.ignoreSearch ? u.split("?")[0] : u); for (const [k, v] of m) if (bare(k) === bare(key(r))) return v.clone(); };
  const cache = (m) => ({ put: async (r, v) => void m.set(key(r), v), match: async (r, o) => find(m, r, o), addAll: async (list) => list.forEach((u) => m.set(key(u), new Response("shell " + u))) });
  const caches = {
    open: async (n) => { if (!stores.has(n)) stores.set(n, new Map()); return cache(stores.get(n)); },
    keys: async () => [...stores.keys()], delete: async (n) => stores.delete(n),
    match: async (r, o) => { for (const m of stores.values()) { const v = find(m, r, o); if (v) return v; } },
  };
  const self = { addEventListener: (t, fn) => { on[t] = fn; }, skipWaiting: async () => {}, clients: { claim: async () => {} }, location: { origin: "https://x.test" } };
  const net = { up: true, calls: 0 };
  const fetch = async (r) => { net.calls++; if (!net.up) throw new TypeError("offline"); return network(r); };
  const shell = vm.runInNewContext(read("sw.js") + ";SHELL", { self, caches, fetch, URL, Promise });
  const event = async (type) => { let p; on[type]({ waitUntil: (x) => { p = x; } }); await p; };
  const get = async (path, { mode = "cors", method = "GET" } = {}) => {
    let p;
    on.fetch({ request: { url: new URL(path, "https://x.test").href, method, mode }, respondWith: (x) => { p = x; } });
    const res = await p; await new Promise((r) => setTimeout(r)); // let the cache write land
    return res;
  };
  return { shell: [...shell], caches, event, get, net };
}
const page = (text, status = 200) => () => new Response(text, { status });

await test("every file of the offline shell exists and is public (one miss breaks the install)", () => {
  for (const entry of loadWorker(page("")).shell) {
    const path = new URL(entry, "https://x.test/").pathname;
    const file = path === "/" ? "index.html" : path.slice(1);
    assert.ok(existsSync(at(file)) || existsSync(at(file + ".html")), `${entry} is missing`);
    assert.ok(isPublic(path), `${entry} is not public`);
  }
});
await test("every module the app loads at start is in the offline shell", () => {
  const { shell } = loadWorker(page(""));
  const have = new Set(shell.map((e) => new URL(e, "https://x.test/").pathname));
  const seen = new Set();
  const walk = (path) => {
    if (seen.has(path)) return; seen.add(path);
    for (const [, spec] of read(path.slice(1)).matchAll(/^(?:import|export)\b[^;]*?from\s*["'](\.[^"']+)["']/gm)) walk(new URL(spec, "https://x.test" + path).pathname);
  };
  walk("/js/app.js");
  assert.ok(seen.size > 5);
  assert.deepEqual([...seen].filter((p) => !have.has(p)), []);
});
await test("every module the app loads carries the version of app.js, so a cached old one never meets a new app", () => {
  const version = read("app.html").match(/js\/app\.js\?v=(\d+)/)?.[1];
  assert.ok(version);
  const seen = new Set(), wrong = [];
  const walk = (file) => {
    if (seen.has(file)) return; seen.add(file);
    for (const [, name, query] of read("js/" + file).matchAll(/^[^/\n]*(?:\bfrom|\bimport\(|\bimport)\s*"\.\/([\w-]+\.js)([^"]*)"/gm)) {
      if (query !== "?v=" + version) wrong.push(`${file} loads ${name}${query}`);
      walk(name);
    }
  };
  walk("app.js");
  for (const f of ["db.js", "stats.js", "seed.js", "sync.js", "float.js", "ocr.js", "ppocr.js", "seed-data.js", "sync-core.js"]) assert.ok(seen.has(f), f);
  assert.deepEqual(wrong, []);
  const shell = loadWorker(page("")).shell.filter((e) => seen.has(e.match(/^\.\/js\/([\w-]+\.js)/)?.[1]));
  assert.ok(shell.length > 5);
  assert.deepEqual(shell.filter((e) => !e.endsWith(".js?v=" + version)), [], "sw.js");
});
await test("API calls and writes are left alone", async () => {
  const sw = loadWorker(page("x"));
  assert.equal(await sw.get("/api/sync?since=0"), undefined);
  assert.equal(await sw.get("/js/app.js", { method: "POST" }), undefined);
  assert.equal(await sw.get("https://other.test/a.js"), undefined);
});
await test("online the network wins; offline the last copy, whatever its ?v=", async () => {
  let text = "one";
  const sw = loadWorker(() => new Response(text));
  await sw.event("install");
  const app = sw.shell.find((e) => e.includes("/app.js?v=")).slice(1); // as app.html asks for it
  assert.equal(await (await sw.get(app)).text(), "one");
  text = "two";
  assert.equal(await (await sw.get(app)).text(), "two");
  sw.net.up = false;
  assert.equal(await (await sw.get(app)).text(), "two");
  assert.match(await (await sw.get("/js/db.js?v=9")).text(), /shell/);
});
await test("offline, /app opens the app and an unknown page opens the landing page", async () => {
  const sw = loadWorker(page(""));
  await sw.event("install");
  sw.net.up = false;
  assert.match(await (await sw.get("/app?demo=1", { mode: "navigate" })).text(), /app/);
  assert.match(await (await sw.get("/nope", { mode: "navigate" })).text(), /index/);
});
await test("OCR files are downloaded once, and a failed download is not kept", async () => {
  let status = 500;
  const sw = loadWorker(() => new Response("model", { status }));
  await sw.get("/vendor/ppocr/a.onnx");
  status = 200;
  await sw.get("/vendor/ppocr/a.onnx"); await sw.get("/vendor/ppocr/a.onnx");
  assert.equal(sw.net.calls, 2);
});
await test("a new version removes the old caches", async () => {
  const sw = loadWorker(page(""));
  await sw.caches.open("onespends-v1");
  await sw.event("install"); await sw.event("activate");
  assert.equal((await sw.caches.keys()).includes("onespends-v1"), false);
});
await known("an error page seen once replaces the offline copy of the app", async () => {
  const sw = loadWorker(page("Bad gateway", 502));
  await sw.event("install");
  await sw.get("/app", { mode: "navigate" });
  sw.net.up = false;
  assert.equal((await sw.get("/app", { mode: "navigate" })).status, 200);
});
summary();
