// The share card: every page that names an og:image points at one 1200x630 file that is in this repo and published.
// On 2026-12-28 the file and the tags lived only on the server, uploaded from an old copy of the site.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url));
const URL_OG = "https://onespends.dawnstudio.app/og.png";

const png = read("og.png");
assert.equal(png.toString("latin1", 1, 4), "PNG");
assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]);
assert.ok(JSON.parse(read("_routes.json")).exclude.includes("/og.png"), "og.png is not on the publish allowlist: the site would answer 404 for it");

for (const page of ["index", "tour", "guides", "value"]) {
  const html = read(`${page}.html`).toString();
  const meta = (key) => html.match(new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)"`))?.[1];
  assert.deepEqual(
    ["og:image", "og:image:width", "og:image:height", "twitter:card", "twitter:image"].map(meta),
    [URL_OG, "1200", "630", "summary_large_image", URL_OG], `${page}.html`);
  assert.ok(meta("og:image:alt"), `${page}.html has no og:image:alt`);
}
console.log("ok - share card is in the repo, published and named by every page");
