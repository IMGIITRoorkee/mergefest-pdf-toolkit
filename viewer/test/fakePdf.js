import { vi } from "vitest";

// Just enough of PDF.js's document and page objects for the components.
export function fakePdf(sizes) {
  const pages = sizes.map(({ width, height, text = "" }) => ({
    getViewport: ({ scale }) => ({ width: width * scale, height: height * scale }),
    render: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })),
    streamTextContent: vi.fn(() => text),
  }));
  return {
    numPages: pages.length,
    pages,
    getPage: vi.fn(async (number) => pages[number - 1]),
  };
}

export function loadingTask(result) {
  return {
    promise: result instanceof Error ? Promise.reject(result) : Promise.resolve(result),
    destroy: vi.fn(),
  };
}
