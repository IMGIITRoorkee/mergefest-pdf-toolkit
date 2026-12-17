import { describe, expect, it } from "vitest";

import {
  cappedPixelRatio,
  currentPage,
  fitWidth,
  layoutPages,
  MAX_CANVAS_DIMENSION,
  MAX_CANVAS_PIXELS,
  pagesNear,
  visiblePageRect,
  zoomIn,
  zoomOut,
} from "../src/layout.js";

const A4 = { width: 595, height: 842 };

describe("layoutPages", () => {
  it("stacks pages with a gap above, between and below", () => {
    expect(layoutPages([A4, A4], 1, 10)).toEqual([
      { top: 10, width: 595, height: 842 },
      { top: 862, width: 595, height: 842 },
    ]);
  });

  it("scales and rounds down", () => {
    const [page] = layoutPages([A4], 1.5);
    expect(page.width).toBe(892);
    expect(page.height).toBe(1263);
  });

  it("handles pages of different sizes", () => {
    const landscape = { width: 842, height: 595 };
    const layout = layoutPages([A4, landscape, A4], 1, 10);
    expect(layout.map((box) => box.top)).toEqual([10, 862, 1467]);
  });
});

describe("currentPage", () => {
  const layout = layoutPages([A4, A4, A4], 1, 10);

  it("is the first page at the top", () => {
    expect(currentPage(layout, 0, 600)).toBe(1);
  });

  it("changes once a page passes a third of the way down", () => {
    expect(currentPage(layout, 600, 600)).toBe(1);
    expect(currentPage(layout, 700, 600)).toBe(2);
  });

  it("handles exact boundary when page top equals the reading line", () => {
    const scrollTop = layout[1].top - 200;
    expect(currentPage(layout, scrollTop, 600)).toBe(2);
    expect(currentPage(layout, scrollTop - 1, 600)).toBe(1);
  });

  it("is the last page when scrolled to the bottom", () => {
    const bottom = layout[2].top + layout[2].height + 10 - 600;
    expect(currentPage(layout, bottom, 600)).toBe(3);
  });

  it("is the first page when everything fits on screen", () => {
    expect(currentPage(layoutPages([A4, A4], 0.5), 0, 2000)).toBe(1);
  });

  it("is 1 for an empty layout", () => {
    expect(currentPage([], 0, 600)).toBe(1);
  });

  it("finds pages accurately in large mixed-size documents", () => {
    const sizes = Array.from({ length: 300 }, (_, i) =>
      i % 3 === 0 ? { width: 842, height: 595 } : A4,
    );
    const largeLayout = layoutPages(sizes, 1, 12);
    const targetBox = largeLayout[249];
    expect(currentPage(largeLayout, targetBox.top, 800)).toBe(250);
  });
});

describe("pagesNear", () => {
  const layout = layoutPages(Array(10).fill(A4), 1, 10);

  it("includes a screen above and below", () => {
    expect(pagesNear(layout, 0, 600)).toEqual([1, 2]);
    expect(pagesNear(layout, 4000, 600)).toEqual([4, 5, 6, 7]);
  });

  it("excludes pages whose bottom equals the from boundary and top equals the to boundary", () => {
    const single = [{ top: 100, width: 500, height: 200 }];
    expect(pagesNear(single, 900, 600)).toEqual([]);
    expect(pagesNear(single, -1100, 600)).toEqual([]);
  });

  it("handles large documents with varying page heights", () => {
    const sizes = Array.from({ length: 300 }, (_, i) =>
      i % 2 === 0 ? { width: 595, height: 400 } : { width: 595, height: 1200 },
    );
    const largeLayout = layoutPages(sizes, 1, 10);
    const targetScroll = largeLayout[150].top;
    const nearby = pagesNear(largeLayout, targetScroll, 800);
    expect(nearby).toContain(151);
    expect(nearby[0]).toBeLessThan(151);
    expect(nearby[nearby.length - 1]).toBeGreaterThan(151);
  });

  it("is empty for an empty layout", () => {
    expect(pagesNear([], 0, 600)).toEqual([]);
  });
});

describe("zoom", () => {
  it("steps up and down", () => {
    expect(zoomIn(1)).toBe(1.25);
    expect(zoomOut(1)).toBe(0.75);
  });

  it("snaps an in-between scale to the next step", () => {
    expect(zoomIn(1.1)).toBe(1.25);
    expect(zoomOut(1.1)).toBe(1);
  });

  it("stops at the ends", () => {
    expect(zoomIn(4)).toBe(4);
    expect(zoomOut(0.5)).toBe(0.5);
  });

  it("fits the width, within the zoom limits", () => {
    expect(fitWidth(595, 619, 12)).toBe(1);
    expect(fitWidth(595, 100)).toBe(0.5);
    expect(fitWidth(100, 5000)).toBe(4);
  });
});

describe("cappedPixelRatio", () => {
  it("keeps devicePixelRatio unchanged under the pixel and dimension caps", () => {
    expect(cappedPixelRatio(500, 700, 3)).toBe(3);
    expect(cappedPixelRatio(595, 842, 1)).toBe(1);
  });

  it("caps the ratio when width * height * dpr^2 exceeds maxPixels", () => {
    // A4 at 400% on a 3x phone: 2380 * 3368 * 9 ≈ 72.1M pixels.
    const width = 2380;
    const height = 3368;
    const ratio = cappedPixelRatio(width, height, 3);

    expect(ratio).toBeLessThan(3);
    expect(Math.floor(width * ratio) * Math.floor(height * ratio)).toBeLessThanOrEqual(
      MAX_CANVAS_PIXELS,
    );
    expect(Math.floor(Math.max(width, height) * ratio)).toBeLessThanOrEqual(MAX_CANVAS_DIMENSION);
  });

  it("caps the ratio when a single side exceeds maxDimension even if area is under maxPixels", () => {
    // 200 * 2000 * 9 = 3.6M <= 4M, but 2000 * 3 = 6000 > 4096.
    const width = 200;
    const height = 2000;
    const ratio = cappedPixelRatio(width, height, 3);

    expect(ratio).toBeCloseTo(MAX_CANVAS_DIMENSION / height);
    expect(Math.floor(height * ratio)).toBeLessThanOrEqual(MAX_CANVAS_DIMENSION);
  });

  it("handles zero-sized pages safely", () => {
    expect(cappedPixelRatio(0, 842, 3)).toBe(3);
  });
});

describe("visiblePageRect", () => {
  const page = { left: 0, top: 100, width: 2000, height: 3000 };

  it("returns null when the page is outside the viewport", () => {
    expect(visiblePageRect(page, { left: 0, top: 3200, width: 400, height: 800 })).toBeNull();
    expect(visiblePageRect(page, { left: 2100, top: 100, width: 400, height: 800 })).toBeNull();
  });

  it("returns the intersection in page-local CSS coordinates", () => {
    expect(visiblePageRect(page, { left: 300, top: 500, width: 400, height: 800 })).toEqual({
      left: 300,
      top: 400,
      width: 400,
      height: 800,
    });
  });

  it("clamps partial overlap to page bounds", () => {
    expect(visiblePageRect(page, { left: -20, top: 60, width: 400, height: 800 })).toEqual({
      left: 0,
      top: 0,
      width: 380,
      height: 760,
    });
  });
});
