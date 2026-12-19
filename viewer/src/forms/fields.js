// A page's form fields, shown by PDF.js's AnnotationLayer as HTML inputs.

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

// Puts the page's fields into div. Values are read from and written to the
// document's annotation storage, so they outlive the layer: a page scrolled
// away and back, or zoomed, shows them again. Scripts never run.
export async function showFields(
  pdfjs,
  { storage, fieldObjects },
  { page, div, scale, canvasMap },
) {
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
}
