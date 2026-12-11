import type { Raster } from "./raster.ts";

export interface LayerRegistration {
  scale: number;
  dx: number;
  dy: number;
  /** Mean per-sample RGB difference (lower is better). */
  error: number;
}

export interface RegisterOptions {
  /** Allowed relative scale range around `master.h / layer.h`. Default `[0.9, 1.1]`. */
  scaleRange?: readonly [number, number];
  /** Max horizontal/vertical shift in master pixels during coarse search. Default `48`. */
  maxShift?: number;
  /** Sampling stride across opaque pixels of the layer. Default `2`. */
  stride?: number;
}

/** Tight bounding box of pixels with alpha >= threshold. */
export function alphaBounds(raster: Raster, threshold = 16): { x0: number; y0: number; x1: number; y1: number } | null {
  const { w, h, data } = raster;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] >= threshold) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < x0 ? null : { x0, y0, x1, y1 };
}

/**
 * Finds `(scale, dx, dy)` that aligns a keyed layer plate back onto the Master character raster.
 * Uses coarse-to-fine search over opaque layer pixels matched against the Master's RGB silhouette.
 */
export function registerLayer(master: Raster, layer: Raster, options: RegisterOptions = {}): LayerRegistration {
  const mw = master.w, mh = master.h, md = master.data;
  const lw = layer.w, lh = layer.h, ld = layer.data;
  const baseScale = mh / lh;
  const fallback: LayerRegistration = { scale: baseScale, dx: (mw - lw * baseScale) / 2, dy: 0, error: Infinity };
  const bounds = alphaBounds(layer, 200);
  if (!bounds) return fallback;

  const stride = Math.max(1, options.stride ?? 2);
  const pts: number[] = [];
  for (let y = bounds.y0; y <= bounds.y1; y += stride) {
    for (let x = bounds.x0; x <= bounds.x1; x += stride) {
      const i = (y * lw + x) * 4;
      if (ld[i + 3] >= 200) pts.push(x, y, ld[i], ld[i + 1], ld[i + 2]);
    }
  }
  const count = pts.length / 5;
  if (count < 4) return fallback;

  const score = (scale: number, dx: number, dy: number): number => {
    let err = 0;
    let hits = 0;
    for (let k = 0; k < pts.length; k += 5) {
      const mx = Math.round(pts[k] * scale + dx);
      const my = Math.round(pts[k + 1] * scale + dy);
      if (mx < 0 || my < 0 || mx >= mw || my >= mh) { err += 300; continue; }
      const mi = (my * mw + mx) * 4;
      if (md[mi + 3] < 128) { err += 200; continue; }
      const d = Math.abs(md[mi] - pts[k + 2]) + Math.abs(md[mi + 1] - pts[k + 3]) + Math.abs(md[mi + 2] - pts[k + 4]);
      err += Math.min(d, 180);
      hits++;
    }
    return hits < count * 0.2 ? Infinity : err / count + Math.abs(scale - baseScale) * 8;
  };

  const [sMin, sMax] = options.scaleRange ?? [0.9, 1.1];
  const maxShift = options.maxShift ?? 48;
  let best: LayerRegistration = { ...fallback, error: score(fallback.scale, fallback.dx, fallback.dy) };

  // Coarse grid
  const coarseStep = Math.max(4, Math.round(maxShift / 8));
  for (let sf = sMin; sf <= sMax + 1e-6; sf += 0.04) {
    const sc = baseScale * sf;
    const cx0 = (mw - lw * sc) / 2;
    for (let dy = -maxShift; dy <= maxShift; dy += coarseStep) {
      for (let dxOff = -maxShift; dxOff <= maxShift; dxOff += coarseStep) {
        const dx = cx0 + dxOff;
        const e = score(sc, dx, dy);
        if (e < best.error) best = { scale: sc, dx, dy, error: e };
      }
    }
  }

  // Fine refinement (3 px -> 1 px)
  for (const step of [3, 1]) {
    const sStep = step === 3 ? 0.01 : 0.0025;
    const cur = { ...best };
    for (let ds = -sStep * 4; ds <= sStep * 4 + 1e-9; ds += sStep) {
      const sc = cur.scale + ds;
      for (let dy = cur.dy - step * 3; dy <= cur.dy + step * 3; dy += step) {
        for (let dx = cur.dx - step * 3; dx <= cur.dx + step * 3; dx += step) {
          const e = score(sc, dx, dy);
          if (e < best.error) best = { scale: sc, dx, dy, error: e };
        }
      }
    }
  }
  return best;
}
