import { getDocument, GlobalWorkerOptions, TextLayer } from "pdfjs-dist";

// PDF.js parses PDFs in a web worker, and the app has to tell it where the
// worker script is served from (see the README). Everything that touches
// pdfjs-dist goes through this file, so tests can swap it for a fake.
export function setWorkerSrc(src) {
  GlobalWorkerOptions.workerSrc = src;
}

export function loadDocument(url) {
  return getDocument({ url });
}

export function renderTextLayer({ textContentSource, container, viewport }) {
  const layer = new TextLayer({ textContentSource, container, viewport });
  return {
    promise: layer.render(),
    cancel: () => layer.cancel(),
  };
}
