import { describe, expect, it, vi } from "vitest";

import { createPdfjs } from "../src/pdfjs.js";

function fakePdfjs() {
  return {
    GlobalWorkerOptions: {},
    getDocument: vi.fn(({ url }) => ({
      promise: Promise.resolve({ url }),
      destroy: vi.fn(() => Promise.resolve()),
    })),
  };
}

describe("lazy PDF.js loading", () => {
  it("does not load PDF.js when the worker path is set", () => {
    const importer = vi.fn(() => Promise.resolve(fakePdfjs()));
    const pdfjs = createPdfjs(importer);

    expect(pdfjs.setWorkerSrc("/worker.mjs")).toBeUndefined();
    expect(importer).not.toHaveBeenCalled();
  });

  it("loads PDF.js once for many documents", async () => {
    const fake = fakePdfjs();
    const importer = vi.fn(() => Promise.resolve(fake));
    const pdfjs = createPdfjs(importer);
    pdfjs.setWorkerSrc("/worker.mjs");

    const tasks = Array.from({ length: 20 }, (_, i) => pdfjs.loadDocument(`${i}.pdf`));
    await Promise.all(tasks.map((task) => task.promise));

    expect(importer).toHaveBeenCalledTimes(1);
    expect(fake.getDocument).toHaveBeenCalledTimes(20);
    expect(fake.GlobalWorkerOptions.workerSrc).toBe("/worker.mjs");
  });

  it("tries again after a failed load", async () => {
    const importer = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(fakePdfjs());
    const pdfjs = createPdfjs(importer);

    await expect(pdfjs.loadDocument("a.pdf").promise).rejects.toThrow("offline");
    await expect(pdfjs.loadDocument("a.pdf").promise).resolves.toEqual({ url: "a.pdf" });
    expect(importer).toHaveBeenCalledTimes(2);
  });

  it("does not open the document if it is closed while PDF.js loads", async () => {
    const fake = fakePdfjs();
    let arrive;
    const importer = () => new Promise((resolve) => (arrive = () => resolve(fake)));
    const pdfjs = createPdfjs(importer);

    const task = pdfjs.loadDocument("a.pdf");
    const rejected = expect(task.promise).rejects.toThrow("cancelled");
    task.destroy();
    arrive();
    await rejected;

    expect(fake.getDocument).not.toHaveBeenCalled();
  });

  it("destroys the PDF.js task when closed after loading started", async () => {
    const fake = fakePdfjs();
    const pdfjs = createPdfjs(() => Promise.resolve(fake));

    const task = pdfjs.loadDocument("a.pdf");
    await task.promise;
    await task.destroy();

    expect(fake.getDocument.mock.results[0].value.destroy).toHaveBeenCalledTimes(1);
  });
});
