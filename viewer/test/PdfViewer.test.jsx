import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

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

  it("lays out immediately from page 1 and updates when different page sizes resolve", async () => {
    let resolvePage2;
    const page1 = {
      getViewport: ({ scale }) => ({ width: 600 * scale, height: 800 * scale }),
      render: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })),
    };
    const page2 = {
      getViewport: ({ scale }) => ({ width: 800 * scale, height: 400 * scale }),
      render: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })),
    };
    const page2Promise = new Promise((resolve) => {
      resolvePage2 = () => resolve(page2);
    });
    const progressivePdf = {
      numPages: 2,
      getPage: vi.fn((number) => (number === 1 ? Promise.resolve(page1) : page2Promise)),
    };
    loadDocument.mockImplementation(() => loadingTask(progressivePdf));

    render(<PdfViewer url="/mixed.pdf" />);

    expect(await screen.findByText("1 / 2")).toBeInTheDocument();
    expect(screen.getByLabelText("Page 2")).toHaveStyle({ width: "600px", height: "800px" });

    await act(async () => {
      resolvePage2();
    });

    await waitFor(() => {
      expect(screen.getByLabelText("Page 2")).toHaveStyle({ width: "800px", height: "400px" });
    });
  });

  it("lands on initialPage after mixed page sizes resolve in a 300-page PDF", async () => {
    let resolveRest;
    const portrait = {
      getViewport: ({ scale }) => ({ width: 600 * scale, height: 800 * scale }),
      render: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })),
    };
    const landscape = {
      getViewport: ({ scale }) => ({ width: 800 * scale, height: 400 * scale }),
      render: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })),
    };
    const restGate = new Promise((resolve) => {
      resolveRest = resolve;
    });
    const mixedPdf = {
      numPages: 300,
      getPage: vi.fn((number) =>
        number === 1 ? Promise.resolve(portrait) : restGate.then(() => landscape),
      ),
    };
    loadDocument.mockImplementation(() => loadingTask(mixedPdf));

    render(<PdfViewer url="/mixed-300.pdf" initialPage={150} />);

    expect(await screen.findByText("150 / 300")).toBeInTheDocument();

    await act(async () => {
      resolveRest();
    });

    await waitFor(() => {
      expect(screen.getByLabelText("Page 150")).toHaveStyle({ width: "800px", height: "400px" });
    });
    const scroller = document.querySelector(".ptk-scroll");
    const expectedTop = 12 + 800 + 12 + 148 * (400 + 12) - 12;
    expect(scroller.scrollTop).toBe(expectedTop);
    expect(screen.getByText("150 / 300")).toBeInTheDocument();
  });
});
