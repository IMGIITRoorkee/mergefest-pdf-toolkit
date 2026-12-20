// @vitest-environment jsdom
import { fireEvent, waitFor } from "@testing-library/react";
import React from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import PdfViewer from "../src/PdfViewer.jsx";
import { fitWidth, layoutPages } from "../src/layout.js";

vi.mock("../src/useDocument.js", () => {
  const pageRef = { num: 4 };

  const pdf = {
    getDestination: vi.fn(async () => [pageRef, { name: "XYZ" }, 5, 30, 1]),
    getPageIndex: vi.fn(async () => 3),
    getPage: vi.fn(async () => ({
      view: [0, 0, 600, 800],
      getViewport: () => ({
        convertToViewportPoint: (x, y) => [x, 800 - y],
        convertToViewportRectangle: (rect) => rect,
      }),
    })),
  };

  return {
    default: () => ({ pdf }),
  };
});

vi.mock("../src/usePageSizes.js", () => ({ default: () => sizes }));

vi.mock("../src/PdfPage.jsx", () => ({
  default: ({ number, onNavigate }) =>
    number === 7 ? (
      <div>
        <button id="direct-link" onClick={() => onNavigate([2, { name: "XYZ" }, 10, 20, 1])}>
          Direct link
        </button>
        <button id="named-link" onClick={() => onNavigate("namedDest")}>
          Named link
        </button>
      </div>
    ) : null,
}));

vi.mock("../src/Toolbar.jsx", () => ({
  default: ({ page, onNext, onPrevious, onZoomIn, onZoomOut }) => (
    <div>
      <span className="ptk-page-number">{page}</span>
      <button id="next" onClick={onNext}>
        Next
      </button>
      <button id="prev" onClick={onPrevious}>
        Previous
      </button>
      <button id="plus" onClick={onZoomIn}>
        +
      </button>
      <button id="minus" onClick={onZoomOut}>
        -
      </button>
    </div>
  ),
}));

const sizes = Array.from({ length: 121 }, (_, i) =>
  i % 2 ? { width: 842, height: 595 } : { width: 595, height: 842 },
);

const onPageChange = vi.fn();

let host, root, el, width, height, resize;

function render(url, initialPage) {
  flushSync(() =>
    root.render(<PdfViewer url={url} initialPage={initialPage} onPageChange={onPageChange} />),
  );

  el = host.querySelector(".ptk-scroll");
}

function scroll() {
  fireEvent.scroll(el);
}

function click(id) {
  flushSync(() => host.querySelector("#" + id).click());
  scroll();
}

beforeEach(() => {
  width = 619;
  height = 420;

  vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(() => width);

  vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(() => height);

  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(measure) {
        this.measure = measure;
      }

      observe(element) {
        if (element.classList.contains("ptk-scroll")) {
          resize = () => flushSync(this.measure);
        }
      }

      disconnect() {}
    },
  );

  host = document.createElement("div");
  document.body.appendChild(host);

  root = createRoot(host);

  onPageChange.mockClear();

  render("one.pdf", 7);
});

afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();

  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("PdfViewer reading position", () => {
  it("applies initialPage once per URL and reports navigation only once", () => {
    const layout = layoutPages(sizes, 1);

    expect(el.scrollTop).toBe(layout[6].top - 12);

    scroll();
    click("next");

    expect(el.scrollTop).toBe(layout[7].top - 12);

    click("prev");
    render("two.pdf", 3);
    scroll();

    expect(el.scrollTop).toBe(layout[2].top - 12);
    expect(onPageChange.mock.calls).toEqual([[7], [8], [7], [3]]);
  });

  it("preserves the last page through five clicks each way without extra notifications", () => {
    const last = layoutPages(sizes, 1)[120];

    el.scrollTop = last.top + 400;
    el.scrollLeft = 160;
    scroll();

    expect(onPageChange.mock.calls).toEqual([[7], [121]]);

    for (let i = 0; i < 5; i++) click("plus");

    expect(el.scrollTop).toBeCloseTo(layoutPages(sizes, 4)[120].top + 610 * 4 - 210);

    for (let i = 0; i < 5; i++) click("minus");

    expect(el.scrollTop).toBeCloseTo(last.top + 400);
    expect(el.scrollLeft).toBeCloseTo(160);
    expect(onPageChange.mock.calls).toEqual([[7], [121]]);

    el.scrollTop = 0;
    scroll();

    expect(onPageChange.mock.calls).toEqual([[7], [121], [1]]);
  });

  it.each(["rotation", "zoom out"])(
    "keeps the toolbar and onPageChange in sync across %s and the next scroll",
    (action) => {
      // The centre is 80px into page 4, so the one-third line is 10px into it.
      el.scrollTop = layoutPages(sizes, 1)[3].top + 80 - height / 2;
      scroll();

      const toolbarPage = () => host.querySelector(".ptk-page-number").textContent;

      expect(toolbarPage()).toBe("4");
      expect(onPageChange.mock.calls).toEqual([[7], [4]]);

      if (action === "rotation") {
        width = 390;
        height = 760;
        resize();
        scroll();
      } else {
        click("minus");
      }

      // The line is now on page 3. Only a reader scroll should change the page.
      expect(toolbarPage()).toBe("4");
      expect(onPageChange.mock.calls).toEqual([[7], [4]]);

      el.scrollTop += 1;
      scroll();

      expect(toolbarPage()).toBe("3");
      expect(onPageChange.mock.calls).toEqual([[7], [4], [3]]);
    },
  );

  it("ignores a temporary scroll clamp before a resize and handles height-only changes", () => {
    const box = layoutPages(sizes, 1)[20];

    el.scrollTop = box.top + box.height * 0.6 - height / 2;
    scroll();

    width = 390;
    height = 760;
    el.scrollTop = 0;

    scroll();
    resize();
    scroll();

    const next = layoutPages(sizes, fitWidth(595, width))[20];

    expect(el.scrollTop).toBeCloseTo(next.top + next.height * 0.6 - 380);

    height = 400;
    resize();
    scroll();

    expect(el.scrollTop).toBeCloseTo(next.top + next.height * 0.6 - 200);

    expect(onPageChange.mock.calls).toEqual([[7], [21]]);
  });

  it("starts a fresh anchor after the reader pans horizontally", () => {
    click("plus");

    el.scrollLeft = 180;
    scroll();

    click("plus");

    const before = layoutPages(sizes, 1.25);
    const after = layoutPages(sizes, 1.5);
    const dx = 180 + width / 2 - before[1].width / 2;

    expect(el.scrollLeft).toBeCloseTo(
      after[1].width / 2 + (dx * after[6].width) / before[6].width - width / 2,
    );

    expect(onPageChange.mock.calls).toEqual([[7]]);
  });

  it("captures the latest DOM position even when the scroll event has not fired yet", () => {
    const before = layoutPages(sizes, 1);

    el.scrollTop = before[6].top + 410;
    el.scrollLeft = 90;

    click("plus");

    const after = layoutPages(sizes, 1.25);

    expect(el.scrollTop).toBeCloseTo(
      after[6].top + (620 * after[6].height) / before[6].height - 210,
    );

    expect(onPageChange.mock.calls).toEqual([[7]]);
  });

  it("keeps the same pixel inside a gap through zoom and resize", () => {
    const before = layoutPages(sizes, 1);

    el.scrollTop = before[7].top - 4 - height / 2;
    scroll();

    click("plus");

    const after = layoutPages(sizes, 1.25);

    expect(el.scrollTop + height / 2).toBe(after[7].top - 4);

    height = 600;
    resize();
    scroll();

    expect(el.scrollTop + height / 2).toBe(after[7].top - 4);
    expect(onPageChange.mock.calls).toEqual([[7]]);
  });

  it("navigates to a direct PDF destination and reports the page", async () => {
    click("direct-link");

    await waitFor(() => {
      expect(onPageChange).toHaveBeenCalledWith(3);
    });

    const layout = layoutPages(sizes, 1);
    expect(el.scrollTop).toBe(layout[2].top + 780 - 12);
    expect(el.scrollLeft).toBe(133);
  });

  it("navigates to a named PDF destination and reports the page", async () => {
    click("named-link");

    await waitFor(() => {
      expect(onPageChange).toHaveBeenCalledWith(4);
    });

    const layout = layoutPages(sizes, 1);
    expect(el.scrollTop).toBe(layout[3].top + 770 - 12);
    expect(el.scrollLeft).toBe(5);
  });
});
