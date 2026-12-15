import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { cappedPixelRatio, MAX_CANVAS_DIMENSION, MAX_CANVAS_PIXELS } from "../src/layout.js";
import PdfViewer from "../src/PdfViewer.jsx";
import { loadDocument } from "../src/pdfjs.js";
import { fakePdf, loadingTask } from "./fakePdf.js";

vi.mock("../src/pdfjs.js", () => ({ loadDocument: vi.fn() }));

const PAGE = { width: 600, height: 800 };

let pdf;

beforeEach(() => {
  pdf = fakePdf([PAGE, PAGE, PAGE]);
  loadDocument.mockReset();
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

    expect(await screen.findByText("Download")).toHaveAttribute("href", "/notice.pdf");
  });

  it("says so when the PDF can't be opened", async () => {
    loadDocument.mockImplementation(() => loadingTask(new Error("Invalid PDF structure.")));

    render(<PdfViewer url="/broken.pdf" />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't open this PDF. Invalid PDF structure.",
    );
    expect(screen.getByLabelText("Next page")).toBeDisabled();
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
});
