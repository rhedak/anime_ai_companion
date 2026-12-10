import assert from "node:assert/strict";
import { test } from "node:test";
import { cutout, dilateTransparentRgb, KEYS, toRaster } from "../src/studio/cutout.ts";
import { makeRaster } from "../src/studio/raster.ts";
import { registerLayer } from "../src/studio/register.ts";

test("slate keying removes #CFD5DF while keeping pure white eye sclera intact", () => {
  const [kr, kg, kb] = KEYS.slate;
  const img = makeRaster(48, 48, [kr, kg, kb, 255]);
  // Paint a pure-white sclera patch in the center.
  for (let y = 18; y < 30; y++) {
    for (let x = 14; x < 34; x++) {
      const i = (y * 48 + x) * 4;
      img.data[i] = 255;
      img.data[i + 1] = 255;
      img.data[i + 2] = 255;
      img.data[i + 3] = 255;
    }
  }
  const c = cutout(img, { key: "slate", band: 2, floor: 0 });
  const r = toRaster(48, 48, c, 3);
  // Corner is transparent background.
  assert.equal(r.data[3], 0);
  // Center white sclera is fully opaque white.
  const mid = (24 * 48 + 24) * 4;
  assert.deepEqual([r.data[mid], r.data[mid + 1], r.data[mid + 2], r.data[mid + 3]], [255, 255, 255, 255]);
  // 1px outside the white patch has alpha=0 but RGB dilated to white (no dark/slate fringe for WebGL).
  const edge = (17 * 48 + 24) * 4;
  assert.equal(r.data[edge + 3], 0);
  assert.equal(r.data[edge], 255);
});

test("dilateTransparentRgb fills transparent neighbours without altering alpha", () => {
  const r = makeRaster(10, 10, [0, 0, 0, 0]);
  const c = (5 * 10 + 5) * 4;
  r.data[c] = 180; r.data[c + 1] = 40; r.data[c + 2] = 50; r.data[c + 3] = 255;
  const d = dilateTransparentRgb(r, 2);
  const n2 = (5 * 10 + 7) * 4;
  assert.equal(d.data[n2 + 3], 0);
  assert.deepEqual([d.data[n2], d.data[n2 + 1], d.data[n2 + 2]], [180, 40, 50]);
  const far = (0 * 10 + 0) * 4;
  assert.deepEqual([d.data[far], d.data[far + 1], d.data[far + 2], d.data[far + 3]], [0, 0, 0, 0]);
});

test("registerLayer recovers translation (dx, dy) of a shifted layer onto the master", () => {
  const master = makeRaster(64, 64, [0, 0, 0, 0]);
  const layer = makeRaster(64, 64, [0, 0, 0, 0]);
  // Paint a crimson square at (22..42, 16..36) on master, and shifted by (-7, +5) on layer.
  for (let y = 0; y < 20; y++) {
    for (let x = 0; x < 20; x++) {
      const mi = ((16 + y) * 64 + (22 + x)) * 4;
      master.data[mi] = 160; master.data[mi + 1] = 30; master.data[mi + 2] = 40; master.data[mi + 3] = 255;
      const li = ((21 + y) * 64 + (15 + x)) * 4;
      layer.data[li] = 160; layer.data[li + 1] = 30; layer.data[li + 2] = 40; layer.data[li + 3] = 255;
    }
  }
  const reg = registerLayer(master, layer, { scaleRange: [0.98, 1.02], maxShift: 16, stride: 1 });
  assert.ok(Math.abs(reg.dx - 7) <= 1, `expected dx~7, got ${reg.dx}`);
  assert.ok(Math.abs(reg.dy - -5) <= 1, `expected dy~-5, got ${reg.dy}`);
  assert.ok(reg.error < 1, `expected low error, got ${reg.error}`);
});
