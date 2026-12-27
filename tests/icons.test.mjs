// App icons: one green to every edge, nothing lost in a circle crop, a maskable file of its own.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FIELD, ICONS, decode, iconPath, render } from "../scripts/build-icons.mjs";

let failed = 0;
const test = (name, fn) => {
  try { fn(); console.log(`ok - ${name}`); } catch (e) { failed++; console.error(`not ok - ${name}: ${e.message}`); }
};
const load = (file) => decode(readFileSync(iconPath(file)));

for (const icon of ICONS) {
  test(`${icon.file}: one field to the edge, mark inside the ${icon.safe * 100}% circle`, () => {
    const { width, height, rgb } = load(icon.file);
    assert.deepEqual([width, height], [icon.size, icon.size]);
    const c = (width - 1) / 2;
    let reach = 0, mark = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 3;
      if (FIELD.every((v, k) => v === rgb[o + k])) continue;
      mark++;
      reach = Math.max(reach, Math.hypot(x - c, y - c) / width);
    }
    assert.ok(mark > width * height * 0.1, "the receipt is missing");
    assert.ok(reach <= icon.safe, `another colour ${(reach * 100).toFixed(1)}% from the centre, limit ${icon.safe * 100}%`);
  });
  test(`${icon.file}: is what scripts/build-icons.mjs draws`, () => {
    assert.ok(render(load("icon-512.png"), icon).rgb.equals(load(icon.file).rgb), "run node scripts/build-icons.mjs");
  });
}

test("manifest: the maskable icon is its own file", () => {
  const { icons } = JSON.parse(readFileSync(new URL("../manifest.webmanifest", import.meta.url), "utf8"));
  const src = (p) => icons.filter((i) => i.purpose.split(" ").includes(p)).map((i) => i.src);
  assert.deepEqual(src("maskable"), ["./icons/icon-512-maskable.png"]);
  assert.ok(!src("any").includes("./icons/icon-512-maskable.png"));
});

if (failed) { console.error(`${failed} failed`); process.exit(1); }
