// PDF.js parses PDFs in a web worker, and the app has to tell it where the
// worker script is served from (see the README). Everything that touches

export function createPdfjs(importPdfjs) {
  let workerSrc;
  let loaded = null;
  let loading = null;

  function load() {
    if (!loading) {
      loading = importPdfjs().then(
        (pdfjs) => {
          loaded = pdfjs;
          if (workerSrc) pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
          return pdfjs;
        },
        (error) => {
          loading = null;
          throw error;
        },
      );
    }
    return loading;
  }

  return {
    setWorkerSrc(src) {
      workerSrc = src;
      if (loaded) loaded.GlobalWorkerOptions.workerSrc = src;
    },

    loadDocument(url) {
      let task = null;
      let destroyed = false;

      const promise = load().then((pdfjs) => {
        if (destroyed) throw new Error("Loading was cancelled");
        task = pdfjs.getDocument({ url });
        return task.promise;
      });

      return {
        promise,
        destroy() {
          destroyed = true;
          return task ? task.destroy() : Promise.resolve();
        },
      };
    },
  };
}

const pdfjs = createPdfjs(() => import("pdfjs-dist"));

export const setWorkerSrc = pdfjs.setWorkerSrc;
export const loadDocument = pdfjs.loadDocument;
