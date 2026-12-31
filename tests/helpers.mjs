// Shared by the tests: a runner, the real Worker with sign-in stubbed, and pages driven in headless Chrome.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

let passed = 0;
export async function test(name, fn) {
  try { await fn(); passed++; console.log(`ok - ${name}`); }
  catch (e) { console.error(`FAIL - ${name}\n  ${e.stack || e}`); process.exitCode = 1; }
}
// A defect that is recorded but not fixed yet: passes while it is there, fails once it is fixed.
// Whoever fixes it changes known() to test().
export const known = (name, fn) => test(`known defect: ${name}`, async () => {
  try { await fn(); } catch (e) { if (e instanceof assert.AssertionError) return; throw e; }
  assert.fail("this is fixed now: change known() to test()");
});
export const summary = () => console.log(`${passed} passed`);

// worker/src/worker.js on the fake D1. @dawn-studio/auth is not in this repo, so sign-in is a stub:
// the session is the cookie "user=<id>", and the code or link token is right when it is `good`.
const auth = "data:text/javascript," + encodeURIComponent(`
  const user = (id) => ({ id, email: id + "@example.com" });
  export const defineAuth = (c) => c, createD1Store = (db) => db, ensureAuthSchema = async () => {}, requestIp = () => "192.0.2.1";
  export const getSessionUser = async (s, c, req) => { const m = /user=(\\w+)/.exec(req.headers.get("cookie") || ""); return m ? user(m[1]) : null; };
  export const requestMagicLink = async (s, c, { email }) => { if (email === "throw") throw new Error("boom"); return email; };
  export const verifyCode = async (s, c, { email, code }) => code === "good" ? { ok: true, user: user(email), sessionToken: email } : { ok: false, result: code };
  export const verifyMagicToken = async (s, c, token) => token.startsWith("a") ? { ok: true, user: user("ann"), sessionToken: "ann" } : { ok: false, reason: "invalid-token" };
  export const sessionCookie = (t) => "user=" + t + "; Path=/", destroySession = async () => ({ clearCookie: "user=; Path=/; Max-Age=0" });`);

export async function realWorker() {
  registerHooks({ resolve: (s, c, next) => (s === "@dawn-studio/auth" ? { url: auth, shortCircuit: true } : next(s, c)) });
  const { default: worker } = await import("../worker/src/worker.js");
  const { makeFakeD1 } = await import("../worker/test/fake-d1.mjs");
  const newEnv = async () => {
    const env = { DB: makeFakeD1() };
    for (const id of ["ann", "bob"]) await env.DB.prepare("INSERT INTO users (id, email) VALUES (?, ?)").bind(id, `${id}@example.com`).run();
    return env;
  };
  return { worker, newEnv };
}

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" };

// Opens a page served from the repo root in headless Chrome, runs `script` in it, and returns the JSON the script
// posts to /result. `onRequest(req, body)` may answer a request first.
export async function chromeResult(script, onRequest = () => null) {
  const chrome = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((p) => p && existsSync(p));
  assert.ok(chrome, "Chrome not found: set CHROME_PATH");
  const root = fileURLToPath(new URL("..", import.meta.url));
  let done;
  const result = new Promise((r) => { done = r; });
  const server = createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks).toString();
    const path = new URL(req.url, "http://x").pathname;
    if (path === "/result") { res.end(); return done(JSON.parse(body)); }
    if (path === "/probe") { res.setHeader("content-type", "text/html"); return res.end(`<!DOCTYPE html><meta charset="utf-8"><body><script>${script}</script>`); }
    const answer = await onRequest(req, body);
    if (answer) {
      res.writeHead(answer.status, Object.fromEntries(answer.headers));
      return res.end(Buffer.from(await answer.arrayBuffer()));
    }
    const file = join(root, path);
    // no service worker here: it would stand between the page and this server
    if (path === "/sw.js" || !existsSync(file) || !TYPES[extname(file)]) { res.statusCode = 404; return res.end(); }
    res.setHeader("content-type", TYPES[extname(file)]);
    res.end(readFileSync(file));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const dir = mkdtempSync(join(tmpdir(), "onespends-test-"));
  const browser = spawn(chrome, ["--headless=new", "--no-sandbox", "--disable-gpu", "--no-first-run", "--window-size=1400,900", "--remote-debugging-port=0",
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", `--user-data-dir=${dir}`, `http://127.0.0.1:${server.address().port}/probe`], { stdio: "ignore" });
  const exited = new Promise((r) => browser.on("exit", r));
  let timer;
  try {
    return await Promise.race([result, new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("no result from Chrome in 90 s")), 90000); })]);
  } finally {
    clearTimeout(timer); browser.kill(); await exited;
    server.closeAllConnections(); server.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

// Runs `cases` (a function that is given `it` and returns nothing) in a page served from the repo root.
// `it(name, fn)` and `it.known(name, fn)` report back as tests here. `onRequest(req, body)` may answer first.
export async function inChrome(cases, onRequest = () => null) {
  const page = async (run) => {
    class Mismatch extends Error {}
    const results = [];
    window.eq = (got, want, what = "") => {
      const [g, w] = [got, want].map((v) => JSON.stringify(v));
      if (g !== w) throw new Mismatch(`${what} got ${g}, want ${w}`);
    };
    window.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    window.until = async (fn, what) => {
      for (let i = 0; i < 600; i++) { const v = await fn(); if (v) return v; await window.sleep(50); }
      throw new Error("timed out: " + what);
    };
    const add = (known) => async (name, fn) => {
      let error = null, mismatch = false;
      try { await fn(); } catch (e) { error = String(e.stack || e); mismatch = e instanceof Mismatch; }
      results.push({ name, known, error, mismatch });
    };
    const it = add(false); it.known = add(true);
    let crash = null;
    try { await run(it); } catch (e) { crash = String(e.stack || e); }
    await fetch("/result", { method: "POST", body: JSON.stringify({ results, crash }) });
  };
  const got = await chromeResult(`(${page})(${cases})`, onRequest);
  assert.ok(!got.crash, got.crash);
  assert.ok(got.results.length, "no case ran");
  for (const r of got.results) {
    await (r.known ? known : test)(r.name, () => {
      if (r.error && r.mismatch) assert.fail(r.error);
      if (r.error) throw new Error(r.error);
    });
  }
}
