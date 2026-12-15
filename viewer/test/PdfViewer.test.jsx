import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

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
});
