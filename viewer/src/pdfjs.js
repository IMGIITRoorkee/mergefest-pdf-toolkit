// PDF.js parses PDFs in a web worker, and the app has to tell it where the
// worker script is served from (see the README). Everything that touches
// pdfjs-dist goes through this file, so tests can swap it for a fake, and
// pdfjs-dist is only downloaded the first time a PDF or thumbnail is shown.

let workerSrc;
let pdfjsPromise = null;
let loadedPdfjs = null;

export function getPdfjs() {
  if (loadedPdfjs) return Promise.resolve(loadedPdfjs);
  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist").then(
      (mod) => {
        if (workerSrc !== undefined) {
          mod.GlobalWorkerOptions.workerSrc = workerSrc;
        }
        loadedPdfjs = mod;
        return mod;
      },
      (error) => {
        pdfjsPromise = null;
        throw error;
      },
    );
  }
  return pdfjsPromise;
}

export function setWorkerSrc(src) {
  workerSrc = src;
  if (loadedPdfjs) {
    loadedPdfjs.GlobalWorkerOptions.workerSrc = src;
  }
}

// With fillable, PDF.js never evaluates code from the document, and the
// viewer never runs its scripts (see forms/index.js).
export function loadDocument(url, { fillable = false } = {}) {
  let destroyed = false;
  let innerTask = null;

  const promise = getPdfjs().then((pdfjs) => {
    if (destroyed) return undefined;
    innerTask = pdfjs.getDocument(fillable ? { url, isEvalSupported: false } : { url });
    return innerTask.promise;
  });

  return {
    promise,
    destroy: () => {
      destroyed = true;
      if (innerTask) innerTask.destroy();
    },
  };
}

export function renderTextLayer({ textContentSource, container, viewport }) {
  let cancelled = false;
  let layer = null;

  const promise = getPdfjs().then((pdfjs) => {
    if (cancelled) return undefined;
    layer = new pdfjs.TextLayer({ textContentSource, container, viewport });
    return layer.render();
  });

  return {
    promise,
    cancel: () => {
      cancelled = true;
      if (layer) layer.cancel();
    },
  };
}
