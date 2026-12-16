import { vi } from "vitest";

export function fakePdf(sizes, { info = {}, xmp = null } = {}) {
  const pages = sizes.map(({ width, height, text = "", rotate = 0 }) => ({
    rotate,

    getViewport: vi.fn(({ scale, rotation = rotate }) => {
      const sideways = rotation % 180 !== 0;

      return {
        width: (sideways ? height : width) * scale,
        height: (sideways ? width : height) * scale,
      };
    }),

    render: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })),
    streamTextContent: vi.fn(() => text),
  }));

  return {
    numPages: pages.length,
    pages,
    getPage: vi.fn(async (number) => pages[number - 1]),
    getMetadata: vi.fn(async () => ({
      info,
      metadata: xmp ? { get: (name) => xmp[name] ?? null } : null,
    })),
  };
}

export function loadingTask(result) {
  return {
    promise: result instanceof Error ? Promise.reject(result) : Promise.resolve(result),
    destroy: vi.fn(),
  };
}
