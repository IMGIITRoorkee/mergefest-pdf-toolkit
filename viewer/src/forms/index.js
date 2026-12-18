// Filling in PDF forms. PdfViewer loads this file with import() only when it
// has the fillable prop, so apps that don't use forms never download it.
// pdf-lib, which writes the filled-in copy, is loaded on the first download.

import { getPdfjs } from "../pdfjs.js";

// The viewer doesn't follow links or run named actions from form buttons.
const NO_LINKS = {
  eventBus: null,
  addLinkAttributes() {},
  executeNamedAction() {},
  executeSetOCGState() {},
  getAnchorUrl: () => "#",
  getDestinationHash: () => "#",
  goToDestination() {},
};

function fileNameFromUrl(url) {
  try {
    const last = new URL(url, "http://localhost/").pathname.split("/").pop();
    const decoded = decodeURIComponent(last);
    if (decoded) return decoded.toLowerCase().endsWith(".pdf") ? decoded : `${decoded}.pdf`;
  } catch {
    // Fall back to the default below.
  }
  return "form.pdf";
}

// Saves bytes as a file through a blob URL that is revoked straight away.
export function downloadBytes(bytes, fileName) {
  const href = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  try {
    const link = document.createElement("a");
    link.href = href;
    link.download = fileName;
    link.rel = "noopener";
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(href);
  }
}

// Reads what the viewer needs to know about the document's form, and returns
// the functions the pages and the Download button use.
export async function openForm(pdf) {
  const pdfjs = await getPdfjs();
  const [metadata, fieldObjects] = await Promise.all([
    pdf.getMetadata().catch(() => null),
    pdf.getFieldObjects().catch(() => null),
  ]);
  const info = metadata?.info ?? {};
  const storage = pdf.annotationStorage;

  return {
    // XFA forms without AcroForm fields can't be filled in by PDF.js.
    xfaOnly: Boolean(info.IsXFAPresent && !info.IsAcroFormPresent),
    // Saving rewrites the file, which breaks any digital signature in it.
    signed: Boolean(info.IsSignaturesPresent),

    // Options for page.render(). Fields are left off the page's canvas and
    // drawn by the field layer instead; check boxes and radio buttons are
    // drawn into canvasMap for the layer to show.
    drawOptions(canvasMap) {
      return { annotationMode: pdfjs.AnnotationMode.ENABLE_FORMS, annotationCanvasMap: canvasMap };
    },

    // Puts the page's fields into div as HTML inputs. Values are read from
    // and written to the document's annotation storage, so they outlive the
    // layer: a page scrolled away and back, or zoomed, shows them again.
    async showFields({ page, div, scale, canvasMap }) {
      const viewportAt = (at) => page.getViewport({ scale: at }).clone({ dontFlip: true });
      const annotations = (await page.getAnnotations({ intent: "display" })).filter(
        (annotation) => annotation.annotationType === pdfjs.AnnotationType.WIDGET,
      );
      const layer = new pdfjs.AnnotationLayer({
        div,
        page,
        viewport: viewportAt(scale),
        annotationCanvasMap: canvasMap,
        annotationStorage: storage,
        linkService: NO_LINKS,
      });
      div.style.setProperty("--total-scale-factor", String(scale));
      await layer.render({
        annotations,
        renderForms: true,
        enableScripting: false,
        hasJSActions: false,
        enableAnnotationEditing: false,
        fieldObjects,
      });
      return {
        zoom(at) {
          div.style.setProperty("--total-scale-factor", String(at));
          layer.update({ viewport: viewportAt(at) });
        },
        // Shows check boxes and radio buttons the page canvas has just drawn.
        refresh() {
          layer.refreshCanvases();
        },
        destroy() {
          layer.destroy();
        },
      };
    },

    // Saves a filled-in copy without scripts, as fileName or a name taken
    // from url. The bytes come from PDF.js, so nothing is fetched again.
    async download({ fileName, url }) {
      const [{ fillCopy }, data] = await Promise.all([import("./save.js"), pdf.getData()]);
      const bytes = await fillCopy(data, storage.serializable.map ?? new Map());
      downloadBytes(bytes, fileName ?? fileNameFromUrl(url));
    },
  };
}
