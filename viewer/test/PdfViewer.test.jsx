import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { cappedPixelRatio, MAX_CANVAS_DIMENSION, MAX_CANVAS_PIXELS } from "../src/layout.js";
import PdfViewer from "../src/PdfViewer.jsx";
import { loadDocument, renderTextLayer } from "../src/pdfjs.js";
import { fakePdf, loadingTask } from "./fakePdf.js";

vi.mock("../src/pdfjs.js", () => ({
  loadDocument: vi.fn(),
  renderTextLayer: vi.fn(({ textContentSource, container }) => {
    if (textContentSource) {
      const span = document.createElement("span");
      span.textContent = textContentSource;
      container.appendChild(span);
    }
    return { promise: Promise.resolve(), cancel: vi.fn() };
  }),
}));

const PAGE = { width: 600, height: 800, text: "Sample notice text" };

let pdf;

beforeEach(() => {
  pdf = fakePdf([PAGE, PAGE, PAGE]);
  loadDocument.mockReset();
  renderTextLayer.mockClear();
  loadDocument.mockImplementation(() => loadingTask(pdf));
});

describe("PdfViewer", () => {
  it("shows the pages once the document loads", async () => {
    render(<PdfViewer url="/notice.pdf" />);

    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(await screen.findByText("1 / 3")).toBeInTheDocument();
    expect(screen.getAllByRole("img").map((page) => page.getAttribute("aria-label"))).toEqual([
      "Page 1",
      "Page 2",
      "Page 3",
    ]);
    expect(loadDocument).toHaveBeenCalledWith("/notice.pdf");
  });

  it("draws the pages near the screen", async () => {
    render(<PdfViewer url="/notice.pdf" />);
    await screen.findByText("1 / 3");

    await waitFor(() => expect(pdf.pages[0].render).toHaveBeenCalled());
  });

  it("builds a text layer only for drawn pages near the screen", async () => {
    render(<PdfViewer url="/notice.pdf" />);
    await screen.findByText("1 / 3");

    await waitFor(() => expect(pdf.pages[0].streamTextContent).toHaveBeenCalled());
    expect(pdf.pages[2].streamTextContent).not.toHaveBeenCalled();

    const firstPage = document.querySelector('[data-page="1"]');
    const textLayer = firstPage.querySelector(".textLayer");
    expect(textLayer).toBeInTheDocument();
    expect(textLayer).toHaveTextContent("Sample notice text");
    expect(textLayer.style.getPropertyValue("--total-scale-factor")).toBe("1");
  });

  it("updates the text layer scale when zooming and handles scanned pages", async () => {
    const user = userEvent.setup();
    pdf = fakePdf([
      { width: 600, height: 800, text: "Notice heading" },
      { width: 600, height: 800, text: "" },
    ]);
    render(<PdfViewer url="/notice.pdf" />);
    await screen.findByText("100%");

    await waitFor(() => expect(renderTextLayer).toHaveBeenCalledTimes(2));
    const scannedLayer = document.querySelector('[data-page="2"] .textLayer');
    expect(scannedLayer).toBeInTheDocument();
    expect(scannedLayer).toBeEmptyDOMElement();

    await user.click(screen.getByLabelText("Zoom in"));
    await waitFor(() => {
      const firstLayer = document.querySelector('[data-page="1"] .textLayer');
      expect(firstLayer.style.getPropertyValue("--total-scale-factor")).toBe("1.25");
    });
  });

  it("moves between pages with the buttons", async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn();
    render(<PdfViewer url="/notice.pdf" onPageChange={onPageChange} />);
    await screen.findByText("1 / 3");

    expect(screen.getByLabelText("Previous page")).toBeDisabled();

    await user.click(screen.getByLabelText("Next page"));
    await user.click(screen.getByLabelText("Next page"));

    expect(screen.getByText("3 / 3")).toBeInTheDocument();
    expect(screen.getByLabelText("Next page")).toBeDisabled();
    expect(onPageChange.mock.calls).toEqual([[2], [3]]);

    await user.click(screen.getByLabelText("Previous page"));
    expect(screen.getByText("2 / 3")).toBeInTheDocument();
  });

  it("updates the page number while scrolling", async () => {
    render(<PdfViewer url="/notice.pdf" />);
    await screen.findByText("1 / 3");
    const scroller = document.querySelector(".ptk-scroll");

    // Page 2 starts at 12 + 800 + 12 = 824.
    fireEvent.scroll(scroller, { target: { scrollTop: 600 } });
    expect(screen.getByText("2 / 3")).toBeInTheDocument();

    fireEvent.scroll(scroller, { target: { scrollTop: 0 } });
    expect(screen.getByText("1 / 3")).toBeInTheDocument();
  });

  it("zooms in and out in steps", async () => {
    const user = userEvent.setup();
    render(<PdfViewer url="/notice.pdf" />);
    await screen.findByText("100%");

    await user.click(screen.getByLabelText("Zoom in"));
    expect(screen.getByText("125%")).toBeInTheDocument();
    expect(screen.getByLabelText("Page 1")).toHaveStyle({ width: "750px", height: "1000px" });

    await user.click(screen.getByLabelText("Zoom out"));
    await user.click(screen.getByLabelText("Zoom out"));
    expect(screen.getByText("75%")).toBeInTheDocument();
  });

  it("links to the file for download", async () => {
    render(<PdfViewer url="/notice.pdf" />);

    const link = await screen.findByText("Download");
    expect(link).toHaveAttribute("href", "/notice.pdf");
    expect(link).toHaveAttribute("download", "");
  });

  it("uses fileName for the downloaded file and replaces invalid characters", async () => {
    const { rerender } = render(<PdfViewer url="/notice.pdf" fileName="Hostel fee notice" />);

    expect(await screen.findByText("Download")).toHaveAttribute(
      "download",
      "Hostel fee notice.pdf",
    );

    rerender(<PdfViewer url="/notice.pdf" fileName="Exam: autumn 2026/27.pdf" />);
    expect(screen.getByText("Download")).toHaveAttribute("download", "Exam- autumn 2026-27.pdf");
  });

  describe("title", () => {
    it("shows nothing and isn't a named region without the prop", async () => {
      render(<PdfViewer url="/notice.pdf" />);
      await screen.findByText("1 / 3");

      expect(document.querySelector(".ptk-title")).toBeNull();
      expect(screen.queryByRole("region")).toBeNull();
      expect(pdf.getMetadata).not.toHaveBeenCalled();
    });

    it("shows the given title, with the full title on hover", async () => {
      const title = "Hostel and mess fee for the spring semester";
      render(<PdfViewer url="/notice.pdf" title={title} />);

      const shown = await screen.findByText(title);
      expect(shown).toHaveAttribute("title", title);
      expect(screen.getByRole("region", { name: title })).toHaveClass("ptk-viewer");
    });

    it("shows a title in Hindi", async () => {
      const title = "छात्रावास एवं भोजनालय शुल्क, वसंत सत्र 2027";
      render(<PdfViewer url="/notice.pdf" title={title} />);

      expect(await screen.findByText(title)).toHaveAttribute("dir", "auto");
      expect(screen.getByRole("region", { name: title })).toBeInTheDocument();
    });

    it("shows nothing for a blank title", async () => {
      render(<PdfViewer url="/notice.pdf" title={"  \n "} />);
      await screen.findByText("1 / 3");

      expect(document.querySelector(".ptk-title")).toBeNull();
      expect(screen.queryByRole("region")).toBeNull();
    });

    it("uses the title stored in the PDF with title={true}", async () => {
      pdf = fakePdf([PAGE], { info: { Title: "Info title" }, xmp: { "dc:title": "XMP title" } });
      render(<PdfViewer url="/notice.pdf" title />);

      expect(await screen.findByText("XMP title")).toBeInTheDocument();
      expect(screen.getByRole("region", { name: "XMP title" })).toBeInTheDocument();
    });

    it("falls back to the document info title when the XMP one is unusable", async () => {
      pdf = fakePdf([PAGE], {
        info: { Title: "  Library   rules  " },
        xmp: { "dc:title": "Untitled" },
      });
      render(<PdfViewer url="/notice.pdf" title />);

      expect(await screen.findByText("Library rules")).toBeInTheDocument();
    });

    it("shows nothing when the PDF has no title, or a blank one", async () => {
      pdf = fakePdf([PAGE], { info: { Title: "   " } });
      render(<PdfViewer url="/notice.pdf" title />);
      await screen.findByText("1 / 1");
      await waitFor(() => expect(pdf.getMetadata).toHaveBeenCalled());
      await act(async () => {});

      expect(document.querySelector(".ptk-title")).toBeNull();
      expect(screen.queryByRole("region")).toBeNull();
    });

    it("shows nothing when the metadata can't be read", async () => {
      pdf.getMetadata.mockRejectedValue(new Error("Bad XMP"));
      render(<PdfViewer url="/notice.pdf" title />);
      await screen.findByText("1 / 3");
      await act(async () => {});

      expect(document.querySelector(".ptk-title")).toBeNull();
    });

    it("never shows the previous document's title after switching", async () => {
      pdf = fakePdf([PAGE], { info: { Title: "Exam schedule" } });
      const { rerender } = render(<PdfViewer url="/first.pdf" title />);
      expect(await screen.findByText("Exam schedule")).toBeInTheDocument();

      let finishMetadata;
      pdf = fakePdf([PAGE, PAGE], { info: { Title: "Library rules" } });
      pdf.getMetadata.mockImplementation(
        () =>
          new Promise((resolve) => {
            finishMetadata = () => resolve({ info: { Title: "Library rules" }, metadata: null });
          }),
      );
      rerender(<PdfViewer url="/second.pdf" title />);

      expect(screen.queryByText("Exam schedule")).toBeNull();
      await screen.findByText("1 / 2");
      expect(screen.queryByText("Exam schedule")).toBeNull();
      expect(document.querySelector(".ptk-title")).toBeNull();

      await act(async () => finishMetadata());
      expect(screen.getByText("Library rules")).toBeInTheDocument();
    });

    it("never shows the previous title when a given title changes with the document", async () => {
      const { rerender } = render(<PdfViewer url="/first.pdf" title="Exam schedule" />);
      expect(await screen.findByText("Exam schedule")).toBeInTheDocument();

      rerender(<PdfViewer url="/second.pdf" />);

      expect(screen.queryByText("Exam schedule")).toBeNull();
      expect(screen.queryByRole("region")).toBeNull();
    });

    describe("in a narrow viewer", () => {
      beforeEach(() => {
        // jsdom has no layout, so pretend every element is 320px wide. This
        // shadows Element.prototype.clientWidth, which reports 0.
        Object.defineProperty(HTMLElement.prototype, "clientWidth", {
          configurable: true,
          get: () => 320,
        });
      });

      afterEach(() => {
        delete HTMLElement.prototype.clientWidth;
      });

      it("makes room for the title by shrinking the other controls", async () => {
        render(<PdfViewer url="/notice.pdf" title="Exam schedule" />);
        await screen.findByText("Exam schedule");

        expect(document.querySelector(".ptk-toolbar")).toHaveClass("ptk-toolbar-compact");
        expect(screen.getByLabelText("Download")).toHaveAttribute("href", "/notice.pdf");
        expect(screen.queryByText("Download")).toBeNull();
      });
    });
  });

  it("says so when the PDF can't be opened", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    loadDocument.mockImplementation(() => loadingTask(new Error("Invalid PDF structure.")));

    render(<PdfViewer url="/broken.pdf" />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't open this PDF. Invalid PDF structure.",
    );
    expect(screen.getByLabelText("Next page")).toBeDisabled();
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("explains what to do when the PDF.js worker isn't configured", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const workerError = new Error('No "GlobalWorkerOptions.workerSrc" specified.');
    loadDocument.mockImplementation(() => {
      throw workerError;
    });

    render(<PdfViewer url="/notice.pdf" />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "PDF.js worker is not configured. Call setWorkerSrc() before rendering (see the README).",
    );
    expect(consoleError).toHaveBeenCalledWith(
      "PDF.js worker is not configured. Call setWorkerSrc() before rendering (see the README).",
      workerError,
    );
    consoleError.mockRestore();
  });

  it("starts again when the URL changes", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<PdfViewer url="/first.pdf" />);
    await screen.findByText("1 / 3");
    await user.click(screen.getByLabelText("Next page"));

    pdf = fakePdf([PAGE]);
    rerender(<PdfViewer url="/second.pdf" />);

    expect(await screen.findByText("1 / 1")).toBeInTheDocument();
    expect(loadDocument).toHaveBeenLastCalledWith("/second.pdf");
  });

  it("stops loading when it goes away", async () => {
    const task = loadingTask(pdf);
    loadDocument.mockImplementation(() => task);
    const { unmount } = render(<PdfViewer url="/notice.pdf" />);
    await act(() => task.promise);

    unmount();

    expect(task.destroy).toHaveBeenCalled();
  });

  it("hides the full-screen button when the Fullscreen API is missing", async () => {
    Object.defineProperty(document, "fullscreenEnabled", {
      value: false,
      configurable: true,
    });

    render(<PdfViewer url="/notice.pdf" />);
    await screen.findByText("1 / 3");

    expect(screen.queryByLabelText("Full screen")).not.toBeInTheDocument();
  });

  it("enters and exits full screen and updates the button label", async () => {
    const user = userEvent.setup();
    Object.defineProperty(document, "fullscreenEnabled", {
      value: true,
      configurable: true,
    });

    const { container } = render(<PdfViewer url="/notice.pdf" />);
    await screen.findByText("1 / 3");

    const viewer = container.firstChild;
    let currentFullscreen = null;
    Object.defineProperty(document, "fullscreenElement", {
      get: () => currentFullscreen,
      configurable: true,
    });
    viewer.requestFullscreen = vi.fn(() => {
      currentFullscreen = viewer;
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    document.exitFullscreen = vi.fn(() => {
      currentFullscreen = null;
      document.dispatchEvent(new Event("fullscreenchange"));
    });

    await user.click(screen.getByLabelText("Full screen"));
    expect(viewer.requestFullscreen).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Exit full screen")).toBeInTheDocument();

    await user.click(screen.getByLabelText("Exit full screen"));
    expect(document.exitFullscreen).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Full screen")).toBeInTheDocument();
  });
  it("applies the theme prop", async () => {
    const { container, rerender } = render(<PdfViewer url="/notice.pdf" />);
    await screen.findByText("1 / 3");
    expect(container.firstChild).toHaveAttribute("data-theme", "auto");

    rerender(<PdfViewer url="/notice.pdf" theme="dark" />);
    expect(container.firstChild).toHaveAttribute("data-theme", "dark");

    rerender(<PdfViewer url="/notice.pdf" theme="light" />);
    expect(container.firstChild).toHaveAttribute("data-theme", "light");
  });

  it("caps base canvas and draws a sharp visible-slice overlay at 400% on 3x DPR", async () => {
    const originalDpr = window.devicePixelRatio;
    window.devicePixelRatio = 3;
    const user = userEvent.setup();
    try {
      render(<PdfViewer url="/notice.pdf" />);
      await screen.findByText("100%");

      // Step up from 100% -> 125% -> 150% -> 200% -> 300% -> 400%.
      for (let i = 0; i < 5; i += 1) {
        await user.click(screen.getByLabelText("Zoom in"));
      }
      expect(screen.getByText("400%")).toBeInTheDocument();

      await waitFor(() => {
        const tile = document.querySelector(".ptk-page-tile");
        expect(tile).not.toBeNull();
        expect(tile.width).toBeGreaterThan(0);
      });

      const baseCanvas = screen.getByLabelText("Page 1");
      expect(baseCanvas.width * baseCanvas.height).toBeLessThanOrEqual(MAX_CANVAS_PIXELS);
      expect(Math.max(baseCanvas.width, baseCanvas.height)).toBeLessThanOrEqual(
        MAX_CANVAS_DIMENSION,
      );

      const tileCanvas = document.querySelector(".ptk-page-tile");
      const expectedTileRatio = cappedPixelRatio(800, 800 - 12, 3);
      expect(tileCanvas.width).toBe(Math.floor(800 * expectedTileRatio));
      expect(tileCanvas.height).toBe(Math.floor((800 - 12) * expectedTileRatio));
      expect(tileCanvas.width * tileCanvas.height).toBeLessThanOrEqual(MAX_CANVAS_PIXELS);
      expect(Math.max(tileCanvas.width, tileCanvas.height)).toBeLessThanOrEqual(
        MAX_CANVAS_DIMENSION,
      );

      const transformCall = pdf.pages[0].render.mock.calls.find(([opts]) =>
        Array.isArray(opts.transform),
      );
      expect(transformCall).toBeDefined();
      expect(transformCall[0].transform).toEqual([1, 0, 0, 1, 0, 0]);
    } finally {
      window.devicePixelRatio = originalDpr;
    }
  });

  it("cancels in-flight tile renders when scrolling to a new part of the page", async () => {
    const originalDpr = window.devicePixelRatio;
    window.devicePixelRatio = 3;
    const user = userEvent.setup();
    try {
      const tasks = [];
      pdf.pages[0].render.mockImplementation((opts) => {
        if (opts.transform) {
          let resolve;
          const promise = new Promise((r) => {
            resolve = r;
          });
          const task = { promise, cancel: vi.fn(), resolve };
          tasks.push(task);
          return task;
        }
        return { promise: Promise.resolve(), cancel: vi.fn() };
      });

      render(<PdfViewer url="/notice.pdf" />);
      await screen.findByText("100%");
      for (let i = 0; i < 5; i += 1) {
        await user.click(screen.getByLabelText("Zoom in"));
      }

      await waitFor(() => expect(tasks.length).toBeGreaterThanOrEqual(1));
      const beforeScroll = tasks.length;
      const activeTask = tasks[beforeScroll - 1];

      const scroller = document.querySelector(".ptk-scroll");
      fireEvent.scroll(scroller, { target: { scrollTop: 500, scrollLeft: 200 } });

      await waitFor(() => expect(activeTask.cancel).toHaveBeenCalled());
      expect(tasks).toHaveLength(beforeScroll + 1);
    } finally {
      window.devicePixelRatio = originalDpr;
    }
  });

  it("releases off-screen canvases on a 50-page PDF so memory stays bounded", async () => {
    pdf = fakePdf(Array(50).fill(PAGE));
    render(<PdfViewer url="/long.pdf" />);
    await screen.findByText("1 / 50");

    await waitFor(() => expect(screen.getByLabelText("Page 1").width).toBeGreaterThan(0));

    const scroller = document.querySelector(".ptk-scroll");
    // Scroll down near page 25 (each page is 800 + 12 = 812px).
    fireEvent.scroll(scroller, { target: { scrollTop: 24 * 812 } });

    await waitFor(() => expect(screen.getByLabelText("Page 25").width).toBeGreaterThan(0));
    expect(screen.getByLabelText("Page 1").width).toBe(0);
    expect(screen.getByLabelText("Page 1").height).toBe(0);

    const activeCanvases = screen
      .getAllByRole("img")
      .filter((canvas) => canvas.width > 0 && canvas.height > 0);
    expect(activeCanvases.length).toBeLessThanOrEqual(4);
  });

  it("redraws the sharp tile when scrolling away and back before the new tile finishes", async () => {
    const originalDpr = window.devicePixelRatio;
    window.devicePixelRatio = 3;
    const user = userEvent.setup();
    try {
      const tileTasks = [];
      pdf.pages[0].render.mockImplementation((opts) => {
        if (opts.transform) {
          let resolve;
          const promise = new Promise((r) => {
            resolve = r;
          });
          const task = { promise, cancel: vi.fn(), resolve };
          tileTasks.push(task);
          return task;
        }
        return { promise: Promise.resolve(), cancel: vi.fn() };
      });

      render(<PdfViewer url="/notice.pdf" />);
      await screen.findByText("100%");
      for (let i = 0; i < 5; i += 1) {
        await user.click(screen.getByLabelText("Zoom in"));
      }

      // Finish the initial 400% tile render.
      await waitFor(() => expect(tileTasks.length).toBeGreaterThanOrEqual(1));
      const initialCount = tileTasks.length;
      await act(async () => {
        tileTasks[initialCount - 1].resolve();
        await tileTasks[initialCount - 1].promise;
      });

      const tileCanvas = document.querySelector(".ptk-page-tile");
      expect(tileCanvas.style.visibility).toBe("visible");

      // Scroll slightly, then scroll right back before the new tile finishes.
      const scroller = document.querySelector(".ptk-scroll");
      fireEvent.scroll(scroller, { target: { scrollTop: 200, scrollLeft: 100 } });
      await waitFor(() => expect(tileTasks).toHaveLength(initialCount + 1));

      fireEvent.scroll(scroller, { target: { scrollTop: 0, scrollLeft: 0 } });
      await waitFor(() => expect(tileTasks).toHaveLength(initialCount + 2));
      expect(tileTasks[initialCount].cancel).toHaveBeenCalled();

      await act(async () => {
        tileTasks[initialCount + 1].resolve();
        await tileTasks[initialCount + 1].promise;
      });
      expect(tileCanvas.style.visibility).toBe("visible");
    } finally {
      window.devicePixelRatio = originalDpr;
    }
  });

  it("redraws the page when zooming in and straight back out mid-render (100% -> 125% -> 100%)", async () => {
    const user = userEvent.setup();
    const baseTasks = [];
    pdf.pages[0].render.mockImplementation(() => {
      let resolve;
      const promise = new Promise((r) => {
        resolve = r;
      });
      const task = { promise, cancel: vi.fn(), resolve };
      baseTasks.push(task);
      return task;
    });

    render(<PdfViewer url="/notice.pdf" />);
    await screen.findByText("100%");

    // Finish initial 100% render.
    await waitFor(() => expect(baseTasks).toHaveLength(1));
    await act(async () => {
      baseTasks[0].resolve();
      await baseTasks[0].promise;
    });

    // Zoom to 125%, then immediately zoom back to 100% before 125% finishes.
    await user.click(screen.getByLabelText("Zoom in"));
    await waitFor(() => expect(baseTasks).toHaveLength(2));

    await user.click(screen.getByLabelText("Zoom out"));
    await waitFor(() => expect(baseTasks).toHaveLength(3));
    expect(baseTasks[1].cancel).toHaveBeenCalled();

    await act(async () => {
      baseTasks[2].resolve();
      await baseTasks[2].promise;
    });

    const pageCanvas = screen.getByLabelText("Page 1");
    expect(pageCanvas.width).toBe(600);
    expect(pageCanvas.height).toBe(800);
  });

  describe("pinch-to-zoom and Ctrl+wheel zoom", () => {
    function pointerEvent(type, { pointerId, clientX, clientY, pointerType = "touch" }) {
      const event = new MouseEvent(type, {
        clientX,
        clientY,
        bubbles: true,
        cancelable: true,
      });
      Object.defineProperty(event, "pointerId", { value: pointerId });
      Object.defineProperty(event, "pointerType", { value: pointerType });
      return event;
    }

    it("previews pinch zoom smoothly and re-renders PDF.js once on release", async () => {
      render(<PdfViewer url="/notice.pdf" />);
      await screen.findByText("100%");
      const initialRenderCalls = pdf.getPage.mock.calls.length;
      const scroller = document.querySelector(".ptk-scroll");
      vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue({
        left: 0,
        top: 0,
        width: 800,
        height: 800,
        right: 800,
        bottom: 800,
      });

      fireEvent(
        scroller,
        pointerEvent("pointerdown", { pointerId: 1, clientX: 200, clientY: 200 }),
      );
      fireEvent(
        scroller,
        pointerEvent("pointerdown", { pointerId: 2, clientX: 300, clientY: 200 }),
      );
      expect(scroller).toHaveClass("ptk-scroll-pinching");

      fireEvent(
        scroller,
        pointerEvent("pointermove", { pointerId: 2, clientX: 350, clientY: 200 }),
      );
      expect(screen.getByText("150%")).toBeInTheDocument();
      const pagesEl = document.querySelector(".ptk-pages");
      expect(pagesEl.style.transform).toContain("scale(1.5)");
      expect(pdf.getPage.mock.calls.length).toBe(initialRenderCalls);

      fireEvent(scroller, pointerEvent("pointerup", { pointerId: 1, clientX: 200, clientY: 200 }));
      expect(scroller).not.toHaveClass("ptk-scroll-pinching");
      expect(pagesEl.style.transform).toBe("");
      await waitFor(() =>
        expect(pdf.getPage.mock.calls.length).toBeGreaterThan(initialRenderCalls),
      );
      fireEvent(scroller, pointerEvent("pointerup", { pointerId: 2, clientX: 350, clientY: 200 }));
      expect(screen.getByText("150%")).toBeInTheDocument();
    });

    it("zooms around cursor on Ctrl+wheel and leaves normal wheel scrolling alone", async () => {
      render(<PdfViewer url="/notice.pdf" />);
      await screen.findByText("100%");
      const scroller = document.querySelector(".ptk-scroll");
      vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue({
        left: 0,
        top: 0,
        width: 800,
        height: 800,
        right: 800,
        bottom: 800,
      });

      const normalWheel = new WheelEvent("wheel", {
        deltaY: -120,
        ctrlKey: false,
        bubbles: true,
        cancelable: true,
      });
      scroller.dispatchEvent(normalWheel);
      expect(normalWheel.defaultPrevented).toBe(false);
      expect(screen.getByText("100%")).toBeInTheDocument();

      const zoomWheel = new WheelEvent("wheel", {
        deltaY: -120,
        clientX: 400,
        clientY: 300,
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      await act(async () => {
        scroller.dispatchEvent(zoomWheel);
      });
      expect(zoomWheel.defaultPrevented).toBe(true);
      expect(screen.queryByText("100%")).toBeNull();
    });

    it("clamps pinch zoom between 50% and 400% and ignores single-finger touch", async () => {
      render(<PdfViewer url="/notice.pdf" />);
      await screen.findByText("100%");
      const scroller = document.querySelector(".ptk-scroll");
      vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue({
        left: 0,
        top: 0,
        width: 800,
        height: 800,
        right: 800,
        bottom: 800,
      });

      const singleDown = pointerEvent("pointerdown", { pointerId: 1, clientX: 200, clientY: 200 });
      const singleMove = pointerEvent("pointermove", { pointerId: 1, clientX: 200, clientY: 120 });
      fireEvent(scroller, singleDown);
      fireEvent(scroller, singleMove);
      expect(singleMove.defaultPrevented).toBe(false);
      expect(scroller).not.toHaveClass("ptk-scroll-pinching");
      fireEvent(scroller, pointerEvent("pointerup", { pointerId: 1, clientX: 200, clientY: 120 }));

      fireEvent(
        scroller,
        pointerEvent("pointerdown", { pointerId: 1, clientX: 300, clientY: 200 }),
      );
      fireEvent(
        scroller,
        pointerEvent("pointerdown", { pointerId: 2, clientX: 350, clientY: 200 }),
      );
      fireEvent(
        scroller,
        pointerEvent("pointermove", { pointerId: 2, clientX: 700, clientY: 200 }),
      );
      expect(screen.getByText("400%")).toBeInTheDocument();
      fireEvent(scroller, pointerEvent("pointerup", { pointerId: 1, clientX: 300, clientY: 200 }));
      fireEvent(scroller, pointerEvent("pointerup", { pointerId: 2, clientX: 700, clientY: 200 }));

      fireEvent(
        scroller,
        pointerEvent("pointerdown", { pointerId: 3, clientX: 100, clientY: 200 }),
      );
      fireEvent(
        scroller,
        pointerEvent("pointerdown", { pointerId: 4, clientX: 500, clientY: 200 }),
      );
      fireEvent(
        scroller,
        pointerEvent("pointermove", { pointerId: 4, clientX: 110, clientY: 200 }),
      );
      expect(screen.getByText("50%")).toBeInTheDocument();
      fireEvent(scroller, pointerEvent("pointerup", { pointerId: 3, clientX: 100, clientY: 200 }));
      fireEvent(scroller, pointerEvent("pointerup", { pointerId: 4, clientX: 110, clientY: 200 }));
    });

    it("keeps the midpoint under the fingers anchored vertically and horizontally on release", async () => {
      render(<PdfViewer url="/notice.pdf" />);
      await screen.findByText("100%");
      const scroller = document.querySelector(".ptk-scroll");
      Object.defineProperty(scroller, "clientWidth", { value: 624, configurable: true });
      Object.defineProperty(scroller, "clientHeight", { value: 800, configurable: true });
      fireEvent(window, new Event("resize"));
      await screen.findByText("100%");
      vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue({
        left: 0,
        top: 0,
        width: 624,
        height: 800,
        right: 624,
        bottom: 800,
      });

      fireEvent(
        scroller,
        pointerEvent("pointerdown", { pointerId: 1, clientX: 450, clientY: 300 }),
      );
      fireEvent(
        scroller,
        pointerEvent("pointerdown", { pointerId: 2, clientX: 550, clientY: 300 }),
      );
      fireEvent(
        scroller,
        pointerEvent("pointermove", { pointerId: 1, clientX: 400, clientY: 300 }),
      );
      fireEvent(
        scroller,
        pointerEvent("pointermove", { pointerId: 2, clientX: 600, clientY: 300 }),
      );
      fireEvent(scroller, pointerEvent("pointerup", { pointerId: 1, clientX: 400, clientY: 300 }));
      fireEvent(scroller, pointerEvent("pointerup", { pointerId: 2, clientX: 600, clientY: 300 }));

      await waitFor(() => expect(screen.getByText("200%")).toBeInTheDocument());
      expect(scroller.scrollLeft).toBe(476);
      expect(scroller.scrollTop).toBe(288);
    });

    it("blocks browser pinch zoom on multi-touch touchmove and Safari gesture events", async () => {
      render(<PdfViewer url="/notice.pdf" />);
      await screen.findByText("100%");
      const scroller = document.querySelector(".ptk-scroll");

      const oneTouch = new Event("touchmove", { bubbles: true, cancelable: true });
      Object.defineProperty(oneTouch, "touches", { value: [{ clientX: 10, clientY: 10 }] });
      scroller.dispatchEvent(oneTouch);
      expect(oneTouch.defaultPrevented).toBe(false);

      const twoTouch = new Event("touchmove", { bubbles: true, cancelable: true });
      Object.defineProperty(twoTouch, "touches", {
        value: [
          { clientX: 10, clientY: 10 },
          { clientX: 50, clientY: 50 },
        ],
      });
      scroller.dispatchEvent(twoTouch);
      expect(twoTouch.defaultPrevented).toBe(true);

      const gestureStart = new Event("gesturestart", { bubbles: true, cancelable: true });
      scroller.dispatchEvent(gestureStart);
      expect(gestureStart.defaultPrevented).toBe(true);

      const gestureChange = new Event("gesturechange", { bubbles: true, cancelable: true });
      scroller.dispatchEvent(gestureChange);
      expect(gestureChange.defaultPrevented).toBe(true);
    });
  });
});
