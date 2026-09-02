import { describe, it, expect } from "vitest";
import {
  MIN_ZOOM, MAX_ZOOM, MIN_FIT_SCALE, ZOOM_STEPS,
  clampZoom, zoomIn, zoomOut, computeFitScale, clampPan,
  computeNextZooms, computeNextPans, isChromiumRenderableImage,
  formatZoomPercent, initialZooms, centerPans, initialFitFlags,
  isRecommended, formatDimension,
  type PanPoint,
} from "./comparisonMath";

function makeGroup(overrides: Partial<DuplicateGroup> = {}): DuplicateGroup {
  return {
    id: "similar_0",
    type: "similar",
    similarity: 95,
    files: [
      { path: "/a.jpg", name: "a.jpg", size: 100 },
      { path: "/b.jpg", name: "b.jpg", size: 100 },
    ],
    totalSize: 200,
    potentialSavings: 100,
    recommendedIdx: 1,
    ...overrides,
  };
}

describe("comparisonMath — clampZoom", () => {
  it("clamps values above MAX_ZOOM", () => {
    expect(clampZoom(10)).toBe(MAX_ZOOM);
    expect(clampZoom(400)).toBe(MAX_ZOOM);
  });

  it("clamps values below MIN_ZOOM", () => {
    expect(clampZoom(0.005)).toBe(MIN_ZOOM);
    expect(clampZoom(0.001)).toBe(MIN_ZOOM);
  });

  it("returns 100% for invalid values (zero, negative, NaN, Infinity)", () => {
    expect(clampZoom(0)).toBe(1);
    expect(clampZoom(-1)).toBe(1);
    expect(clampZoom(NaN)).toBe(1);
    expect(clampZoom(Infinity)).toBe(1);
    expect(clampZoom(-Infinity)).toBe(1);
  });

  it("keeps valid in-range values", () => {
    expect(clampZoom(1)).toBe(1);
    expect(clampZoom(2.5)).toBe(2.5);
  });
});

describe("comparisonMath — zoomIn / zoomOut (MB45: 5% steps, 1%–400%)", () => {
  it("steps up through fixed 5-point zoom levels", () => {
    expect(zoomIn(0.25)).toBe(0.3);  // 25% → 30%
    expect(zoomIn(0.75)).toBe(0.8);  // 75% → 80%
    expect(zoomIn(1)).toBe(1.05);    // 100% → 105%
  });

  it("caps zoomIn at MAX_ZOOM", () => {
    expect(zoomIn(4)).toBe(MAX_ZOOM);
    expect(zoomIn(3.95)).toBe(4);    // 395% → 400%
    expect(zoomIn(3)).toBe(3.05);    // 300% → 305%
  });

  it("steps down through fixed 5-point zoom levels", () => {
    expect(zoomOut(1)).toBe(0.95);   // 100% → 95%
    expect(zoomOut(0.5)).toBe(0.45); // 50% → 45%
    expect(zoomOut(2)).toBe(1.95);   // 200% → 195%
  });

  it("floors zoomOut at MIN_ZOOM (1%)", () => {
    expect(zoomOut(0.01)).toBe(MIN_ZOOM); // 1% stays 1%
    expect(zoomOut(0.02)).toBe(MIN_ZOOM);
  });

  it("handles invalid input safely (falls back to 100% then steps)", () => {
    expect(zoomIn(NaN)).toBe(1.05);
    expect(zoomOut(Infinity)).toBe(0.95);
  });

  it("covers every documented 5-point step from 1% to 400%", () => {
    expect(ZOOM_STEPS[0]).toBe(0.01);
    expect(ZOOM_STEPS[1]).toBe(0.05);
    expect(ZOOM_STEPS[2]).toBe(0.1);
    expect(ZOOM_STEPS[ZOOM_STEPS.length - 1]).toBe(4);
    expect(ZOOM_STEPS.length).toBe(81); // 1 + 80 (5..400)
  });
});

describe("MEGA BATCH 45 — zoom control contract (1% floor, 400% ceiling, 5% steps)", () => {
  it("MIN_ZOOM is exactly 1%", () => {
    expect(MIN_ZOOM).toBe(0.01);
    expect(formatZoomPercent(MIN_ZOOM)).toBe("1%");
  });

  it("MAX_ZOOM is exactly 400%", () => {
    expect(MAX_ZOOM).toBe(4);
    expect(formatZoomPercent(MAX_ZOOM)).toBe("400%");
  });

  it("+ increments by 5 percentage points", () => {
    expect(zoomIn(1)).toBe(1.05);
    expect(zoomIn(1.05)).toBe(1.1);
    expect(zoomIn(0.2)).toBe(0.25);
  });

  it("- decrements by 5 percentage points", () => {
    expect(zoomOut(1)).toBe(0.95);
    expect(zoomOut(1.05)).toBe(1);
    expect(zoomOut(0.25)).toBe(0.2);
  });

  it("clamps below the 1% floor", () => {
    expect(clampZoom(0.001)).toBe(MIN_ZOOM);
    expect(clampZoom(0.009)).toBe(MIN_ZOOM);
    expect(zoomOut(0.01)).toBe(MIN_ZOOM);
  });

  it("clamps above the 400% ceiling", () => {
    expect(clampZoom(100)).toBe(MAX_ZOOM);
    expect(zoomIn(4)).toBe(MAX_ZOOM);
    expect(zoomIn(400)).toBe(MAX_ZOOM);
  });

  it("100% remains exactly 100%", () => {
    expect(clampZoom(1)).toBe(1);
    expect(zoomIn(0.95)).toBe(1);
    expect(formatZoomPercent(1)).toBe("100%");
  });

  it("descends 25% → 20% → 15% → 10% → 5% → 1%", () => {
    expect(zoomOut(0.25)).toBe(0.2);
    expect(zoomOut(0.2)).toBe(0.15);
    expect(zoomOut(0.15)).toBe(0.1);
    expect(zoomOut(0.1)).toBe(0.05);
    expect(zoomOut(0.05)).toBe(0.01);
  });

  it("ascends 1% → 5% → 10% → 15% → 20% → 25% → 30%", () => {
    expect(zoomIn(0.01)).toBe(0.05);
    expect(zoomIn(0.05)).toBe(0.1);
    expect(zoomIn(0.1)).toBe(0.15);
    expect(zoomIn(0.15)).toBe(0.2);
    expect(zoomIn(0.2)).toBe(0.25);
    expect(zoomIn(0.25)).toBe(0.3);
  });

  it("395% → 400% and 400% stays 400%", () => {
    expect(zoomIn(3.95)).toBe(4);
    expect(zoomIn(4)).toBe(4);
    expect(zoomIn(3.999)).toBe(4);
  });

  it("1% stays 1% when pressing -", () => {
    expect(zoomOut(0.01)).toBe(0.01);
    expect(zoomOut(0.011)).toBe(0.01);
  });

  it("has no floating-point drift (every step is its exact percent)", () => {
    for (const step of ZOOM_STEPS) {
      expect(step).toBe(Math.round(step * 100) / 100);
    }
    // consecutive steps differ by exactly 5 points (the 1%→5% floor step is 4)
    for (let i = 1; i < ZOOM_STEPS.length; i += 1) {
      const delta = Math.round((ZOOM_STEPS[i] - ZOOM_STEPS[i - 1]) * 100);
      if (i === 1) expect(delta).toBe(4);   // 1% → 5%
      else expect(delta).toBe(5);           // every other step is exactly 5 points
    }
    // round-trip through the step table is exact
    expect(zoomIn(zoomOut(0.5))).toBe(0.5);
  });

  it("displays every step as its exact percent (1%, 5%, …, 400%)", () => {
    expect(formatZoomPercent(0.01)).toBe("1%");
    expect(formatZoomPercent(0.05)).toBe("5%");
    expect(formatZoomPercent(0.15)).toBe("15%");
    expect(formatZoomPercent(1)).toBe("100%");
    expect(formatZoomPercent(3.95)).toBe("395%");
    expect(formatZoomPercent(4)).toBe("400%");
  });

  it("Fit is preserved (fit scale floors at 1% and respects MAX_ZOOM)", () => {
    expect(computeFitScale(100000, 100000, 800, 600)).toBe(MIN_FIT_SCALE);
    expect(computeFitScale(10, 10, 800, 600)).toBe(MAX_ZOOM);
    expect(computeFitScale(2000, 1000, 800, 600)).toBeCloseTo(0.4);
  });

  it("Zoom All uses the same step functions (each pane snaps 5 points)", () => {
    // zoomAll maps every pane's zoom through zoomIn/zoomOut (ImageComparison).
    const zooms = [1, 0.25, 4];
    const zoomedOut = zooms.map((z) => zoomOut(z));
    expect(zoomedOut).toEqual([0.95, 0.2, 3.95]);
    const zoomedIn = zooms.map((z) => zoomIn(z));
    expect(zoomedIn).toEqual([1.05, 0.3, 4]);
  });
});

describe("comparisonMath — computeFitScale", () => {
  it("fits a landscape image to a smaller viewport preserving aspect ratio", () => {
    // 2000x1000 into 800x600 → limited by width → 0.4
    expect(computeFitScale(2000, 1000, 800, 600)).toBeCloseTo(0.4);
  });

  it("fits a portrait image limited by height", () => {
    // 1000x2000 into 800x600 → limited by height → 0.3
    expect(computeFitScale(1000, 2000, 800, 600)).toBeCloseTo(0.3);
  });

  it("never distorts: returns min of width/height scales", () => {
    const s = computeFitScale(4000, 3000, 1000, 800);
    expect(s).toBeCloseTo(Math.min(1000 / 4000, 800 / 3000));
  });

  it("caps fit scale at MAX_ZOOM for tiny images", () => {
    expect(computeFitScale(10, 10, 800, 600)).toBe(MAX_ZOOM);
  });

  it("floors fit scale at MIN_FIT_SCALE for huge images", () => {
    expect(computeFitScale(100000, 100000, 800, 600)).toBe(MIN_FIT_SCALE);
  });

  it("returns 1 for degenerate inputs (zero / NaN / negative)", () => {
    expect(computeFitScale(0, 0, 800, 600)).toBe(1);
    expect(computeFitScale(NaN, 100, 800, 600)).toBe(1);
    expect(computeFitScale(100, 100, 0, 600)).toBe(1);
    expect(computeFitScale(100, 100, 800, Infinity)).toBe(1);
  });
});

describe("comparisonMath — clampPan", () => {
  it("centers when not zoomed beyond viewport", () => {
    expect(clampPan({ x: 50, y: 50 }, 100, 100, 400, 400, 1)).toEqual({ x: 0, y: 0 });
  });

  it("clamps pan to the overflow bounds when zoomed", () => {
    // 1000x1000 at zoom 2 → rendered 2000x2000, viewport 1000x1000 → max pan 500
    const p = clampPan({ x: 9999, y: -9999 }, 1000, 1000, 1000, 1000, 2);
    expect(p).toEqual({ x: 500, y: -500 });
  });

  it("sanitizes NaN/Infinity pan values to zero", () => {
    expect(clampPan({ x: NaN, y: Infinity }, 1000, 1000, 500, 500, 2)).toEqual({ x: 0, y: 0 });
  });
});

describe("comparisonMath — computeNextZooms (sync zoom)", () => {
  const zooms = [1, 2, 3];

  it("updates only the target index when sync is disabled", () => {
    const next = computeNextZooms(zooms, 1, 4, false);
    expect(next).toEqual([1, 4, 3]);
    expect(zooms).toEqual([1, 2, 3]); // original untouched
  });

  it("updates all panes when sync is enabled", () => {
    const next = computeNextZooms(zooms, 0, 1.5, true);
    expect(next).toEqual([1.5, 1.5, 1.5]);
  });

  it("clamps the incoming zoom value", () => {
    expect(computeNextZooms([1], 0, 100, false)).toEqual([MAX_ZOOM]);
    expect(computeNextZooms([1], 0, -5, false)).toEqual([1]); // negative → 100%
  });

  it("ignores out-of-range index", () => {
    expect(computeNextZooms(zooms, 99, 1.5, false)).toEqual(zooms);
  });
});

describe("comparisonMath — computeNextPans (sync pan)", () => {
  const pans: PanPoint[] = [{ x: 0, y: 0 }, { x: 10, y: 20 }, { x: 5, y: 5 }];

  it("applies delta only to target when sync disabled", () => {
    const next = computeNextPans(pans, 1, { x: 3, y: -2 }, false);
    expect(next).toEqual([{ x: 0, y: 0 }, { x: 13, y: 18 }, { x: 5, y: 5 }]);
  });

  it("applies delta to all panes when sync enabled", () => {
    const next = computeNextPans(pans, 0, { x: 1, y: 1 }, true);
    expect(next).toEqual([{ x: 1, y: 1 }, { x: 11, y: 21 }, { x: 6, y: 6 }]);
  });

  it("does not mutate the source array", () => {
    const before = JSON.stringify(pans);
    computeNextPans(pans, 0, { x: 1, y: 1 }, true);
    expect(JSON.stringify(pans)).toBe(before);
  });

  it("sanitizes non-finite deltas to zero", () => {
    const next = computeNextPans([{ x: 1, y: 1 }], 0, { x: NaN, y: Infinity }, false);
    expect(next).toEqual([{ x: 1, y: 1 }]);
  });
});

describe("comparisonMath — image format detection", () => {
  it("accepts Chromium-renderable formats", () => {
    for (const ext of [".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg", ".bmp", ".JPG", ".PNG"]) {
      expect(isChromiumRenderableImage(ext)).toBe(true);
    }
  });

  it("rejects non-renderable formats (HEIC/HEIF/TIFF)", () => {
    expect(isChromiumRenderableImage(".heic")).toBe(false);
    expect(isChromiumRenderableImage(".heif")).toBe(false);
    expect(isChromiumRenderableImage(".tiff")).toBe(false);
  });

  it("rejects empty/undefined extension", () => {
    expect(isChromiumRenderableImage("")).toBe(false);
    expect(isChromiumRenderableImage(null)).toBe(false);
    expect(isChromiumRenderableImage(undefined)).toBe(false);
  });
});

describe("comparisonMath — formatting", () => {
  it("formats zoom percentage", () => {
    expect(formatZoomPercent(1)).toBe("100%");
    expect(formatZoomPercent(0.5)).toBe("50%");
    expect(formatZoomPercent(2)).toBe("200%");
  });

  it("formats dimensions with fallback", () => {
    expect(formatDimension({ width: 4000, height: 3000 })).toBe("4000 × 3000");
    expect(formatDimension(null)).toBe("—");
    expect(formatDimension({ width: null, height: null })).toBe("—");
    expect(formatDimension({ width: 0, height: 0 })).toBe("—");
  });
});

describe("comparisonMath — initial state", () => {
  it("creates initial zoom/fit/pan arrays of the right size", () => {
    expect(initialZooms(3)).toEqual([1, 1, 1]);
    expect(centerPans(2)).toEqual([{ x: 0, y: 0 }, { x: 0, y: 0 }]);
    expect(initialFitFlags(3)).toEqual([true, true, true]);
  });

  it("handles zero/negative counts", () => {
    expect(initialZooms(0)).toEqual([]);
    expect(centerPans(-1)).toEqual([]);
    expect(initialFitFlags(0)).toEqual([]);
  });
});

describe("comparisonMath — isRecommended (recommendedIdx)", () => {
  it("returns true only for the recommended index", () => {
    const g = makeGroup({ recommendedIdx: 1 });
    expect(isRecommended(1, g)).toBe(true);
    expect(isRecommended(0, g)).toBe(false);
  });

  it("returns false when no duplicate group", () => {
    expect(isRecommended(0, undefined)).toBe(false);
  });

  it("returns false for invalid recommendedIdx", () => {
    const g = makeGroup({ recommendedIdx: NaN });
    expect(isRecommended(0, g)).toBe(false);
  });
});
