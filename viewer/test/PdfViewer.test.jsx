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
});
