// Filling in PDF forms. PdfViewer loads this chunk with import() only when it
// has the fillable prop, so apps that don't use forms never download it.
// pdf-lib, which writes the filled-in copy, is loaded on the first download.

import React from "react";

import { isEmpty } from "./added.js";
import { downloadBytes, fileNameFromUrl } from "./download.js";
import { showFields } from "./fields.js";
import { Bar, ToolbarButtons } from "./FillTools.jsx";
import PageLayer from "./PageLayer.jsx";
import { createStore } from "./store.js";

// Reads what the viewer needs to know about the document's form, and returns
// the form: its store, what the pages and toolbar call, and the components
// PdfViewer and PdfPage show.
export async function openForm(pdf, pdfjs) {
  const [metadata, fieldObjects] = await Promise.all([
    pdf.getMetadata().catch(() => null),
    pdf.getFieldObjects().catch(() => null),
  ]);
  const info = metadata?.info ?? {};
  const storage = pdf.annotationStorage;
  const store = createStore({
    // "Fill in" mode, where clicks on a page add text or ticks.
    filling: false,
    tool: "text",
    // Added text and ticks, in PDF points (see added.js).
    items: [],
    // The item to focus once it's on screen.
    focusId: null,
    saving: false,
    notice: null,
  });
  let lastId = 0;

  const form = {
    // XFA forms without AcroForm fields can't be filled in by PDF.js.
    xfaOnly: Boolean(info.IsXFAPresent && !info.IsAcroFormPresent),
    // Saving rewrites the file, which breaks any digital signature in it.
    signed: Boolean(info.IsSignaturesPresent),
    store,

    // Options for page.render(). Fields are left off the page's canvas and
    // drawn by the field layer instead; check boxes and radio buttons are
    // drawn into canvasMap for the layer to show.
    drawOptions(canvasMap) {
      return { annotationMode: pdfjs.AnnotationMode.ENABLE_FORMS, annotationCanvasMap: canvasMap };
    },

    showFields: (params) => showFields(pdfjs, { storage, fieldObjects }, params),

    setFilling(filling) {
      // Leaving the mode drops text boxes left empty.
      store.update(({ items }) => ({
        filling,
        items: filling ? items : items.filter((item) => !isEmpty(item)),
      }));
    },
    setTool(tool) {
      store.update({ tool });
    },
    addItem(item) {
      lastId += 1;
      const id = `added-${lastId}`;
      store.update(({ items }) => ({ items: [...items, { ...item, id }], focusId: id }));
      return id;
    },
    updateItem(id, change) {
      store.update(({ items }) => ({
        items: items.map((item) => (item.id === id ? { ...item, ...change } : item)),
      }));
    },
    removeItem(id) {
      store.update(({ items }) => ({ items: items.filter((item) => item.id !== id) }));
    },
    focused(id) {
      if (store.get().focusId === id) store.update({ focusId: null });
    },
    dismissNotice() {
      store.update({ notice: null });
    },

    // Saves a filled-in copy without scripts, as fileName or a name taken
    // from url. The bytes come from PDF.js, so nothing is fetched again.
    async download({ fileName, url, confirmed = false }) {
      if (form.signed && !confirmed) {
        store.update({ notice: { signed: true, fileName, url } });
        return;
      }
      store.update({ notice: null, saving: true });
      try {
        const [{ fillCopy }, data] = await Promise.all([import("./save.js"), pdf.getData()]);
        const values = storage.serializable.map ?? new Map();
        const bytes = await fillCopy(data, values, store.get().items);
        downloadBytes(bytes, fileName ?? fileNameFromUrl(url));
        store.update({ saving: false });
      } catch (error) {
        // A FormSaveError is about the file itself (it's protected, say), so
        // trying again can't help. Anything else, like a lost connection while
        // loading pdf-lib, may pass.
        const known = error.name === "FormSaveError";
        if (!known) console.error(error);
        store.update({
          saving: false,
          notice: known
            ? { error: error.message }
            : { error: "Something went wrong while writing it.", retry: { fileName, url } },
        });
      }
    },
  };

  form.PageLayer = function FormPageLayer(props) {
    return <PageLayer form={form} {...props} />;
  };
  form.ToolbarButtons = function FormToolbarButtons(props) {
    return <ToolbarButtons form={form} {...props} />;
  };
  form.Bar = function FormBar() {
    return <Bar form={form} />;
  };
  return form;
}
