import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { expect, it, vi } from "vitest";

import PdfPage from "../src/PdfPage.jsx";

vi.mock("../src/pdfjs.js", () => ({
  renderTextLayer: vi.fn(() => ({
    promise: Promise.resolve(),
    cancel: vi.fn(),
  })),
}));

function createPdf(annotations) {
  const page = {
    getViewport: ({ scale }) => ({
      width: 600 * scale,
      height: 800 * scale,
      convertToViewportRectangle: ([x1, y1, x2, y2]) => [
        x1, 800 - y2, x2, 800 - y1,
      ],
    }),
    getAnnotations: vi.fn(async () => annotations),
    render: vi.fn(() => ({
      promise: Promise.resolve(),
      cancel: vi.fn(),
    })),
    streamTextContent: vi.fn(() => ({})),
  };

  return {
    getPage: vi.fn(async () => page),
    getPageIndex: vi.fn(async () => 1),
  };
}

const dimensions = {
  number: 1,
  width: 600,
  height: 800,
  scale: 1,
  visible: true,
};

it("renders external PDF links that open in a new tab", async () => {
  const pdf = createPdf([
    {
      id: "external-1",
      subtype: "Link",
      rect: [10, 20, 110, 50],
      url: "https://example.com",
      title: "Visit Example",
    },
  ]);

  render(<PdfPage pdf={pdf} {...dimensions} />);

  const link = await screen.findByRole("link", {
    name: "https://example.com",
  });

  expect(link).toHaveAttribute("href", "https://example.com");
  expect(link).toHaveAttribute("target", "_blank");
  expect(link).toHaveAttribute("rel", "noopener noreferrer");
});

it("navigates when an internal PDF link is clicked", async () => {
  const destination = [{ num: 1 }, { name: "XYZ" }, 0, 0, 1];
  const onNavigate = vi.fn();

  const pdf = createPdf([
    {
      id: "internal-1",
      subtype: "Link",
      rect: [10, 20, 110, 50],
      dest: destination,
      title: "Go to another page",
    },
  ]);

  render(
    <PdfPage
      pdf={pdf}
      {...dimensions}
      onNavigate={onNavigate}
    />,
  );

  const link = await screen.findByRole("link", {
    name: "Go to page 2",
  });

  fireEvent.click(link);

  expect(onNavigate).toHaveBeenCalledWith(destination, undefined);
});

it("does not render clickable links in decorative thumbnails", async () => {
  const pdf = createPdf([
    {
      id: "external-1",
      subtype: "Link",
      rect: [10, 20, 110, 50],
      url: "https://example.com",
    },
  ]);

  render(<PdfPage pdf={pdf} {...dimensions} decorative />);

  await waitFor(() => expect(pdf.getPage).toHaveBeenCalled());

  expect(screen.queryByRole("link")).not.toBeInTheDocument();
  expect(pdf.getPage.mock.results[0].value).toBeDefined();
});

it("does not render links with unsafe URL protocols", async () => {
  const pdf = createPdf([
    {
      id: "unsafe-1",
      subtype: "Link",
      rect: [10, 20, 110, 50],
      url: "javascript:alert(1)",
    },
    {
      id: "unsafe-2",
      subtype: "Link",
      rect: [120, 20, 220, 50],
      url: "data:text/html,unsafe",
    },
    {
      id: "unsafe-3",
      subtype: "Link",
      rect: [230, 20, 330, 50],
      url: "file:///etc/passwd",
    },
  ]);

  render(<PdfPage pdf={pdf} {...dimensions} />);

  await waitFor(() => expect(pdf.getPage).toHaveBeenCalled());

  expect(screen.queryByRole("link")).not.toBeInTheDocument();
});
