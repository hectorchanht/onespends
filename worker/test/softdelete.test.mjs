// R3 soft delete by default (conv-575, Dawn-App-Playbook §A): seam test.
// spends is soft by design (append-only log, deletes are tombstone versions);
// users has deleted_at (filtered by @dawn-studio/auth) and is hard-deleted only on
// an account-erasure request. This test fails if
// app code starts hard-deleting either table, or if the schema loses the
// tombstone column or the recorded reasons.
// Run: node worker/test/softdelete.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const schema = read("../schema.sql");
const worker = read("../src/worker.js");

const table = (name) => {
  const m = schema.match(new RegExp(`CREATE TABLE IF NOT EXISTS ${name} \\(([\\s\\S]*?)\\n\\);`));
  assert.ok(m, `schema.sql has CREATE TABLE ${name}`);
  return m[1];
};

// 1. No hard delete of a user-record table in the Worker.
for (const t of ["spends", "users"]) {
  assert.doesNotMatch(worker, new RegExp(`DELETE\\s+FROM\\s+${t}\\b`, "i"), `worker.js must not hard-delete ${t}`);
  assert.doesNotMatch(worker, new RegExp(`TRUNCATE\\s+(TABLE\\s+)?${t}\\b`, "i"), `worker.js must not truncate ${t}`);
}

// 2. spends keeps its tombstone column, and a delete is written as an INSERT of a tombstone version.
const spends = table("spends");
assert.match(spends, /\bdeleted INTEGER NOT NULL DEFAULT 0\b/, "spends keeps the tombstone column");
assert.match(spends, /hard-delete:\s*none/, "spends records that rows are never deleted");
assert.match(
  worker,
  /INSERT INTO spends \(user_id, record_id, payload, updated_at, deleted\)/,
  "a spend delete is appended as a tombstone version",
);
assert.doesNotMatch(worker, /UPDATE\s+spends\b/i, "spends is append-only: no in-place UPDATE");

// 3. users can be soft-deleted, and the Worker adds the column to a database that lacks it.
assert.match(table("users"), /^\s*deleted_at INTEGER,?$/m, "users has deleted_at");
assert.match(worker, /await ensureAuthSchema\(env\.DB\)/, "worker.js brings an older database up to date");

// 4. users records why its only deletion (account erasure) is a real delete.
assert.match(table("users"), /hard-delete:\s*account erasure/, "users records the erasure reason");

console.log("softdelete seam ok");
