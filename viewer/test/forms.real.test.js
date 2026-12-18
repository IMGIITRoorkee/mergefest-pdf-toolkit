// Fills in a made-up form through PDF.js's real field layer, using only the
// keyboard, then saves the copy and reads it back.
import userEvent from "@testing-library/user-event";
import { PDFDocument } from "pdf-lib";
import { afterEach, describe, expect, it, vi } from "vitest";

import { openForm } from "../src/forms/index.js";
import { fillCopy } from "../src/forms/save.js";

// The legacy build runs PDF.js's parser in the test itself.
vi.mock("../src/pdfjs.js", () => ({
  getPdfjs: () => import("pdfjs-dist/legacy/build/pdf.mjs"),
}));

async function makeForm() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 300]);
  const form = doc.getForm();
  form.createTextField("name").addToPage(page, { x: 20, y: 250, width: 200, height: 24 });
  form.createCheckBox("agree").addToPage(page, { x: 20, y: 210, width: 16, height: 16 });
  const year = form.createRadioGroup("year");
  year.addOptionToPage("first", page, { x: 20, y: 170, width: 16, height: 16 });
  year.addOptionToPage("second", page, { x: 60, y: 170, width: 16, height: 16 });
  const hostel = form.createDropdown("hostel");
  hostel.addOptions(["Azad", "Ganga"]);
  hostel.addToPage(page, { x: 20, y: 120, width: 120, height: 24 });
  return doc.save();
}

let task;

afterEach(async () => {
  document.body.replaceChildren();
  await task?.destroy();
});

describe("PDF.js form fields", () => {
  it("can be filled in by keyboard, and the copy keeps the values", async () => {
    const user = userEvent.setup();
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    task = getDocument({ data: await makeForm(), isEvalSupported: false, verbosity: 0 });
    const pdf = await task.promise;
    const form = await openForm(pdf);
    const div = document.createElement("div");
    document.body.append(div);
    const fields = await form.showFields({
      page: await pdf.getPage(1),
      div,
      scale: 1,
      canvasMap: new Map(),
    });

    await user.tab();
    expect(document.activeElement).toHaveAttribute("name", "name");
    await user.keyboard("Ravi");
    await user.tab();
    await user.keyboard(" ");
    // A radio group is one Tab stop; the arrow keys choose within it.
    await user.tab();
    expect(document.activeElement).toHaveAttribute("name", "year");
    await user.keyboard("{ArrowRight}");
    await user.tab();
    expect(document.activeElement.tagName).toBe("SELECT");
    await user.selectOptions(document.activeElement, "Ganga");

    expect(div.querySelector("input[type=text]")).toHaveValue("Ravi");
    expect(div.querySelector("input[type=checkbox]")).toBeChecked();
    expect(div.querySelectorAll("input[type=radio]")[1]).toBeChecked();

    // The values live in the document, not in the inputs.
    fields.zoom(2);
    fields.destroy();
    expect(div.querySelector("input")).toBeNull();

    // jsdom's typed arrays aren't the ones pdf-lib checks for; a browser's are.
    const bytes = new Uint8Array(await pdf.getData());
    const copy = await fillCopy(bytes, pdf.annotationStorage.serializable.map);
    const saved = (await PDFDocument.load(copy)).getForm();
    expect(saved.getTextField("name").getText()).toBe("Ravi");
    expect(saved.getCheckBox("agree").isChecked()).toBe(true);
    expect(saved.getRadioGroup("year").getSelected()).toBe("second");
    expect(saved.getDropdown("hostel").getSelected()).toEqual(["Ganga"]);
  });
});
