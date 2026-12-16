import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { beforeEach, expect, it, vi } from "vitest";

import PdfThumbnail from "../src/PdfThumbnail.jsx";
import { loadDocument } from "../src/pdfjs.js";
import { fakePdf, loadingTask } from "./fakePdf.js";

vi.mock("../src/pdfjs.js", () => ({ loadDocument: vi.fn() }));

beforeEach(() => {
  loadDocument.mockReset();
});

it("draws the first page at the given width", async () => {
  const pdf = fakePdf([{ width: 595, height: 842 }]);
  loadDocument.mockImplementation(() => loadingTask(pdf));

  render(<PdfThumbnail url="/notice.pdf" width={100} />);

  expect(await screen.findByLabelText("Page 1")).toHaveStyle({ width: "100px", height: "141px" });
  // The canvas shows up before the page is drawn on it, so wait for the draw.
  await waitFor(() => expect(pdf.pages[0].render).toHaveBeenCalled());
});

it("shows another page if asked", async () => {
  const pdf = fakePdf([
    { width: 595, height: 842 },
    { width: 842, height: 595 },
  ]);
  loadDocument.mockImplementation(() => loadingTask(pdf));

  render(<PdfThumbnail url="/notice.pdf" page={2} width={100} />);

  expect(await screen.findByLabelText("Page 2")).toHaveStyle({ height: "70px" });
});

it("shows a server thumbnail without requesting the PDF", () => {
  const { container } = render(
    <PdfThumbnail url="/notice.pdf" thumbnailUrl="/notice.jpg" width={100} />,
  );

  expect(container.querySelector("img")).toHaveAttribute("src", "/notice.jpg");
  expect(loadDocument).not.toHaveBeenCalled();
});

it("sizes the thumbnail box to a landscape server image", () => {
  const { container } = render(
    <PdfThumbnail url="/notice.pdf" thumbnailUrl="/notice.jpg" width={100} />,
  );
  const image = container.querySelector("img");
  Object.defineProperty(image, "naturalWidth", { configurable: true, value: 240 });
  Object.defineProperty(image, "naturalHeight", { configurable: true, value: 170 });

  fireEvent.load(image);

  expect(container.querySelector(".ptk-thumbnail")).toHaveStyle({ height: "71px" });
});

it("falls back to the PDF if the server thumbnail fails", async () => {
  const pdf = fakePdf([{ width: 595, height: 842 }]);
  loadDocument.mockImplementation(() => loadingTask(pdf));
  const { container } = render(
    <PdfThumbnail url="/notice.pdf" thumbnailUrl="/missing.jpg" width={100} />,
  );

  fireEvent.error(container.querySelector("img"));

  expect(await screen.findByLabelText("Page 1")).toBeInTheDocument();
  expect(loadDocument).toHaveBeenCalledWith("/notice.pdf");
  await waitFor(() => expect(pdf.pages[0].render).toHaveBeenCalled());
});

it("shows a placeholder when the PDF can't be opened", async () => {
  loadDocument.mockImplementation(() => loadingTask(new Error("Missing PDF")));

  render(<PdfThumbnail url="/missing.pdf" />);

  expect(await screen.findByText("PDF")).toBeInTheDocument();
});
