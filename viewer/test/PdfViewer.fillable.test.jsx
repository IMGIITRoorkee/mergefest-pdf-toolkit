import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import PdfThumbnail from "../src/PdfThumbnail.jsx";
import PdfViewer from "../src/PdfViewer.jsx";
import { fillCopy } from "../src/forms/save.js";
import { loadDocument } from "../src/pdfjs.js";
import { loadingTask } from "./fakePdf.js";

const { formCode, layers, WIDGET } = vi.hoisted(() => ({
  formCode: { loads: 0 },
  layers: [],
  WIDGET: 20,
}));

// Stands in for PDF.js's AnnotationLayer: one text input per widget, read
// from and written to the annotation storage like PDF.js does.
class FakeAnnotationLayer {
  constructor(params) {
    this.params = params;
    this.update = vi.fn();
    this.refreshCanvases = vi.fn();
    this.destroy = vi.fn(() => params.div.replaceChildren());
    layers.push(this);
  }

  async render(options) {
    this.options = options;
    const { div, annotationStorage } = this.params;
    for (const { id, fieldName } of options.annotations) {
      const input = document.createElement("input");
      input.setAttribute("aria-label", fieldName);
      input.value = annotationStorage.getValue(id, { value: "" }).value;
      input.addEventListener("input", () => annotationStorage.setValue(id, { value: input.value }));
      div.append(input);
    }
  }
}

vi.mock("../src/pdfjs.js", () => ({
  loadDocument: vi.fn(),
  renderTextLayer: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })),
  getPdfjs: vi.fn(async () => ({
    AnnotationLayer: FakeAnnotationLayer,
    AnnotationMode: { ENABLE_FORMS: 2 },
    AnnotationType: { WIDGET },
  })),
}));

vi.mock("../src/forms/index.js", async (importOriginal) => {
  formCode.loads += 1;
  return importOriginal();
});

vi.mock("../src/forms/save.js", () => ({
  fillCopy: vi.fn(async () => new Uint8Array([37, 80, 68, 70])),
}));

class FakeStorage {
  values = new Map();
  getValue(id, fallback) {
    return this.values.get(id) ?? fallback;
  }
  setValue(id, value) {
    this.values.set(id, { ...this.values.get(id), ...value });
  }
  get serializable() {
    return { map: this.values.size ? new Map(this.values) : null };
  }
}

// A form with one text field on each page.
function fakeForm(pageCount = 1, info = { IsAcroFormPresent: true }) {
  const pages = Array.from({ length: pageCount }, (_, i) => {
    const viewport = ({ scale }) => ({
      width: 600 * scale,
      height: 800 * scale,
      clone: () => ({ scale }),
    });
    return {
      getViewport: viewport,
      render: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })),
      streamTextContent: vi.fn(() => ""),
      getAnnotations: vi.fn(async () => [
        { id: `${10 + i}R`, annotationType: WIDGET, fieldName: `Name ${i + 1}` },
        { id: `${90 + i}R`, annotationType: 2, fieldName: "a link" },
      ]),
    };
  });
  return {
    numPages: pages.length,
    pages,
    annotationStorage: new FakeStorage(),
    getPage: vi.fn(async (number) => pages[number - 1]),
    getMetadata: vi.fn(async () => ({ info, metadata: null })),
    getFieldObjects: vi.fn(async () => new Map([["Name 1", [{ id: "10R" }]]])),
    getData: vi.fn(async () => new Uint8Array([1, 2, 3])),
  };
}

let pdf;

beforeEach(() => {
  formCode.loads = 0;
  layers.length = 0;
  pdf = fakeForm();
  loadDocument.mockReset();
  loadDocument.mockImplementation(() => loadingTask(pdf));
  fillCopy.mockClear();
  URL.createObjectURL = vi.fn(() => "blob:filled");
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("PdfViewer without fillable", () => {
  it("doesn't load the form code or show fields", async () => {
    render(<PdfViewer url="/form.pdf" />);
    await screen.findByText("1 / 1");
    await waitFor(() => expect(pdf.pages[0].render).toHaveBeenCalled());

    expect(loadDocument).toHaveBeenCalledWith("/form.pdf");
    expect(formCode.loads).toBe(0);
    expect(document.querySelector(".annotationLayer")).toBeNull();
    expect(pdf.pages[0].render.mock.calls[0][0]).not.toHaveProperty("annotationMode");
    expect(screen.getByRole("link", { name: "Download" })).toHaveAttribute("href", "/form.pdf");
  });

  it("never shows fields in thumbnails", async () => {
    render(<PdfThumbnail url="/form.pdf" width={120} />);
    await waitFor(() => expect(pdf.pages[0].render).toHaveBeenCalled());

    expect(formCode.loads).toBe(0);
    expect(document.querySelector(".annotationLayer")).toBeNull();
  });
});

describe("PdfViewer with fillable", () => {
  it("shows the fields with scripts off, and leaves them off the page canvas", async () => {
    render(<PdfViewer url="/form.pdf" fillable />);

    expect(await screen.findByRole("textbox", { name: "Name 1" })).toBeInTheDocument();
    expect(loadDocument).toHaveBeenCalledWith("/form.pdf", { fillable: true });
    expect(formCode.loads).toBe(1);

    const [layer] = layers;
    expect(layer.params.annotationStorage).toBe(pdf.annotationStorage);
    expect(layer.options).toMatchObject({ renderForms: true, enableScripting: false });
    expect(layer.options.fieldObjects).toBeInstanceOf(Map);
    // Only form fields: the link isn't shown.
    expect(layer.options.annotations.map((a) => a.id)).toEqual(["10R"]);

    const drawn = pdf.pages[0].render.mock.calls[0][0];
    expect(drawn.annotationMode).toBe(2);
    expect(drawn.annotationCanvasMap).toBeInstanceOf(Map);
  });

  it("keeps typed values when zooming, and moves the redrawn check boxes in", async () => {
    const user = userEvent.setup();
    render(<PdfViewer url="/form.pdf" fillable />);
    const field = await screen.findByRole("textbox", { name: "Name 1" });

    await user.type(field, "Ravi");
    await user.click(screen.getByRole("button", { name: "Zoom in" }));

    await waitFor(() => expect(layers[0].update).toHaveBeenCalled());
    await waitFor(() => expect(layers[0].refreshCanvases).toHaveBeenCalled());
    expect(layers).toHaveLength(1);
    expect(screen.getByRole("textbox", { name: "Name 1" })).toHaveValue("Ravi");
    expect(pdf.annotationStorage.getValue("10R").value).toBe("Ravi");
  });

  it("keeps typed values when a page is scrolled away and back", async () => {
    const user = userEvent.setup();
    pdf = fakeForm(20);
    render(<PdfViewer url="/form.pdf" fillable />);
    await user.type(await screen.findByRole("textbox", { name: "Name 1" }), "Ravi");

    const scroller = document.querySelector(".ptk-scroll");
    fireEvent.scroll(scroller, { target: { scrollTop: 15 * 812 } });
    await screen.findByRole("textbox", { name: "Name 16" });
    expect(screen.queryByRole("textbox", { name: "Name 1" })).toBeNull();

    fireEvent.scroll(scroller, { target: { scrollTop: 0 } });
    expect(await screen.findByRole("textbox", { name: "Name 1" })).toHaveValue("Ravi");
  });

  it("downloads a filled copy through a blob URL it revokes straight away", async () => {
    const user = userEvent.setup();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    render(<PdfViewer url="/files/hostel-form.pdf?v=2" fillable />);
    await user.type(await screen.findByRole("textbox", { name: "Name 1" }), "Ravi");

    await user.click(screen.getByRole("button", { name: "Download" }));

    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:filled"));
    expect(fillCopy).toHaveBeenCalledWith(
      new Uint8Array([1, 2, 3]),
      new Map([["10R", { value: "Ravi" }]]),
    );
    expect(click).toHaveBeenCalledTimes(1);
    const link = click.mock.contexts[0];
    expect(link.href).toBe("blob:filled");
    expect(link.download).toBe("hostel-form.pdf");
    expect(link.isConnected).toBe(false);
  });

  it("names the copy after the fileName prop", async () => {
    const user = userEvent.setup();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    render(<PdfViewer url="/form.pdf" fileName="Hostel form" fillable />);
    await screen.findByRole("textbox", { name: "Name 1" });

    await user.click(screen.getByRole("button", { name: "Download" }));

    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(click.mock.contexts[0].download).toBe("Hostel form.pdf");
  });

  it("warns before saving a signed PDF", async () => {
    const user = userEvent.setup();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    pdf = fakeForm(1, { IsAcroFormPresent: true, IsSignaturesPresent: true });
    render(<PdfViewer url="/form.pdf" fillable />);
    await screen.findByRole("textbox", { name: "Name 1" });

    await user.click(screen.getByRole("button", { name: "Download" }));
    expect(screen.getByRole("alert")).toHaveTextContent("digitally signed");
    expect(fillCopy).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alert")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Download" }));
    await user.click(screen.getByRole("button", { name: "Download anyway" }));
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says why a copy couldn't be saved", async () => {
    const user = userEvent.setup();
    const problem = new Error("This PDF is protected, so a filled-in copy can't be saved here.");
    problem.name = "FormSaveError";
    fillCopy.mockRejectedValueOnce(problem);
    render(<PdfViewer url="/form.pdf" fillable />);
    await screen.findByRole("textbox", { name: "Name 1" });

    await user.click(screen.getByRole("button", { name: "Download" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't save a filled-in copy. This PDF is protected",
    );
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it("explains that XFA forms can't be filled in, and downloads the file as it is", async () => {
    pdf = fakeForm(1, { IsXFAPresent: true, IsAcroFormPresent: false });
    render(<PdfViewer url="/xfa.pdf" fillable />);

    expect(await screen.findByRole("status")).toHaveTextContent("XFA");
    expect(screen.getByRole("link", { name: "Download" })).toHaveAttribute("href", "/xfa.pdf");
    expect(document.querySelector(".annotationLayer")).toBeNull();
  });
});
