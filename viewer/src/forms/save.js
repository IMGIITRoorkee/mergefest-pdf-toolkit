// Makes the filled-in copy that Download saves. This file and pdf-lib are
// only downloaded the first time someone saves a copy.
//
// The values come from PDF.js's annotation storage, which knows each field
// by the object number of its widget: "23R", or "23R2" when the object's
// generation isn't 0. The same widget is found in pdf-lib by that object
// reference, never by the field's name, because names can repeat or be
// missing.

import {
  degrees,
  LineCapStyle,
  PDFArray,
  PDFBool,
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  PDFHexString,
  PDFName,
  PDFOptionList,
  PDFRadioGroup,
  PDFRef,
  PDFStream,
  PDFTextField,
  rgb,
  StandardFonts,
} from "pdf-lib";

import { pageRotation, TICK_PATH, TICK_STROKE } from "./added.js";

const name = (text) => PDFName.of(text);
const OFF = name("Off");

export class FormSaveError extends Error {
  constructor(message) {
    super(message);
    this.name = "FormSaveError";
  }
}

// The id PDF.js gives the object behind a PDFRef.
export function pdfjsId(ref) {
  const { objectNumber, generationNumber } = ref;
  return generationNumber === 0 ? `${objectNumber}R` : `${objectNumber}R${generationNumber}`;
}

// The PDFRef behind a PDF.js id, or null for ids that aren't objects (such as
// the ids of annotations drawn in the viewer).
export function refFromPdfjsId(id) {
  const match = /^(\d+)R(\d*)$/.exec(id);
  if (!match) return null;
  return PDFRef.of(Number(match[1]), match[2] ? Number(match[2]) : 0);
}

// Every widget of every field, by the reference of the widget's object.
function widgetsByRef(doc, form) {
  const refOf = new Map();
  for (const [ref, object] of doc.context.enumerateIndirectObjects()) refOf.set(object, ref);
  const widgets = new Map();
  for (const field of form.getFields()) {
    for (const widget of field.acroField.getWidgets()) {
      const ref = refOf.get(widget.dict);
      if (ref) widgets.set(ref, { field, widget });
    }
  }
  return widgets;
}

// The stored values, grouped by field: field -> Map(widget dict -> stored
// value). pdf-lib makes new widget objects on each getWidgets() call, so
// widgets are told apart by their dictionaries.
function valuesByField(widgets, values) {
  const fields = new Map();
  for (const [id, stored] of values) {
    const ref = refFromPdfjsId(id);
    const found = ref && widgets.get(ref);
    if (!found || !stored || typeof stored !== "object") continue;
    if (!fields.has(found.field)) fields.set(found.field, new Map());
    fields.get(found.field).set(found.widget.dict, stored);
  }
  return fields;
}

// The value PDF.js stored last for a field shown by several widgets. They
// hold the same value, as PDF.js copies each change to the others.
function storedValue(stored) {
  let value;
  for (const entry of stored.values()) {
    if ("value" in entry) value = entry.value;
  }
  return value;
}

function canWrite(font, text) {
  const characters = new Set(font.getCharacterSet());
  return Array.from(text.replace(/\r\n|\r|\n/g, "")).every((ch) =>
    characters.has(ch.codePointAt(0)),
  );
}

function setText(field, value, font, unwritable) {
  if (typeof value !== "string" || value === (field.getText() ?? "")) return;
  if (!canWrite(font, value)) {
    unwritable.push(field.getName());
    return;
  }
  const maxLength = field.getMaxLength();
  field.setText(maxLength !== undefined ? value.slice(0, maxLength) : value);
}

// Check boxes and radio buttons. PDF.js stores true or false for each widget
// it has shown; a widget it hasn't stored keeps the state it had in the file.
// The field's /V becomes the on-state name of the chosen widget, and every
// widget's /AS shows it on or off.
function setButtons(field, stored) {
  const widgets = field.acroField.getWidgets();
  const wasOn = (widget) => {
    const on = widget.getOnValue();
    return on !== undefined && widget.getAppearanceState() === on;
  };
  const chosen =
    widgets.find((widget) => stored.get(widget.dict)?.value === true) ??
    widgets.find((widget) => stored.get(widget.dict)?.value !== false && wasOn(widget));
  const on = chosen?.getOnValue();
  field.acroField.dict.set(name("V"), on ?? OFF);
  for (const widget of widgets) {
    widget.setAppearanceState(on && widget.getOnValue() === on ? on : OFF);
  }
}

// Dropdowns and lists. PDF.js stores the export value of each chosen option,
// which is what /V holds.
function setChoice(form, field, value, font, unwritable) {
  if (value === undefined) return;
  const wanted = Array.isArray(value) ? value : value === null ? [] : [String(value)];
  const { acroField } = field;
  const current = acroField.getValues().map((v) => v.decodeText());
  if (wanted.length === current.length && wanted.every((v, i) => v === current[i])) return;
  if (!wanted.every((text) => canWrite(font, text))) {
    unwritable.push(field.getName());
    return;
  }
  const values = wanted.map((text) => PDFHexString.fromText(text));
  if (values.length === 0) acroField.dict.delete(name("V"));
  else
    acroField.dict.set(
      name("V"),
      values.length === 1 ? values[0] : acroField.dict.context.obj(values),
    );
  acroField.dict.delete(name("I"));
  form.markFieldAsDirty(field.ref);
}

function fill(doc, values, font, unwritable) {
  if (!doc.catalog.getAcroForm()) return;
  const form = doc.getForm();
  const byField = valuesByField(widgetsByRef(doc, form), values);

  for (const [field, stored] of byField) {
    if (field.isReadOnly()) continue;
    if (field instanceof PDFTextField) {
      setText(field, storedValue(stored), font, unwritable);
    } else if (field instanceof PDFCheckBox || field instanceof PDFRadioGroup) {
      setButtons(field, stored);
    } else if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
      setChoice(form, field, storedValue(stored), font, unwritable);
    }
  }

  // Readers draw each field from its appearance, as NeedAppearances is
  // turned off below. Draw the ones that changed, and any that had none.
  for (const field of form.getFields()) {
    if (!field.needsAppearancesUpdate()) continue;
    try {
      field.defaultUpdateAppearances(font);
    } catch {
      // A field nobody changed, with text the standard font can't write:
      // leave it as the file had it.
    }
  }
}

// Draws the added text and ticks where they were on screen. Their points are
// in the page's own coordinates, and they're turned by the page's rotation so
// they read the right way up when the page is shown rotated.
function drawAdded(doc, items, font, unwritable) {
  const pages = doc.getPages();
  for (const item of items) {
    const page = pages[item.page - 1];
    if (!page) continue;
    const rotate = degrees(pageRotation(page.getRotation().angle));
    if (item.type === "text") {
      if (!item.text.trim()) continue;
      if (!canWrite(font, item.text)) {
        unwritable.push(`text added on page ${item.page}`);
        continue;
      }
      page.drawText(item.text, {
        x: item.x,
        y: item.y,
        size: item.size,
        font,
        rotate,
        color: rgb(0, 0, 0),
      });
    } else if (item.type === "tick") {
      page.drawSvgPath(TICK_PATH, {
        x: item.x,
        y: item.y,
        scale: item.size / 16,
        rotate,
        borderColor: rgb(0, 0, 0),
        borderWidth: TICK_STROKE,
        borderLineCap: LineCapStyle.Round,
      });
    }
  }
}

function isScript(action) {
  return (
    action instanceof PDFDict &&
    (action.lookup(name("S")) === name("JavaScript") || action.has(name("JS")))
  );
}

// Takes script actions out of an action and the actions chained after it
// with /Next. Returns false if the action itself is a script.
function keepWithoutScripts(context, action, seen = new Set()) {
  const dict = context.lookup(action);
  if (!(dict instanceof PDFDict) || seen.has(dict)) return true;
  seen.add(dict);
  if (isScript(dict)) return false;
  const next = dict.get(name("Next"));
  if (next === undefined) return true;
  const chained = context.lookup(next);
  if (chained instanceof PDFArray) {
    const kept = chained.asArray().filter((item) => keepWithoutScripts(context, item, seen));
    if (kept.length > 0) dict.set(name("Next"), context.obj(kept));
    else dict.delete(name("Next"));
  } else if (!keepWithoutScripts(context, next, seen)) {
    dict.delete(name("Next"));
  }
  return true;
}

function cleanDict(context, dict) {
  // /AA holds the actions run on events like opening a page, focusing a
  // field or typing in it; /JavaScript is the document's named scripts.
  dict.delete(name("AA"));
  dict.delete(name("JavaScript"));
  for (const key of ["A", "OpenAction"]) {
    const action = dict.get(name(key));
    if (action !== undefined && !keepWithoutScripts(context, action)) dict.delete(name(key));
  }
}

function visitAll(context, visit) {
  const seen = new Set();
  const walk = (object) => {
    if (object instanceof PDFStream) {
      walk(object.dict);
    } else if (object instanceof PDFDict) {
      if (seen.has(object)) return;
      seen.add(object);
      visit(object);
      for (const [, value] of object.entries()) walk(value);
    } else if (object instanceof PDFArray) {
      for (const item of object.asArray()) walk(item);
    }
  };
  for (const [, object] of context.enumerateIndirectObjects()) walk(object);
}

// Drops the objects nothing points to any more, such as the scripts taken
// out above, so they aren't written into the copy at all.
function dropUnreachable(context) {
  const reached = new Set();
  const pending = Object.values(context.trailerInfo).filter(Boolean);
  while (pending.length > 0) {
    const object = pending.pop();
    if (object instanceof PDFRef) {
      if (reached.has(object)) continue;
      reached.add(object);
      const target = context.lookup(object);
      if (target !== undefined) pending.push(target);
    } else if (object instanceof PDFStream) {
      pending.push(object.dict);
    } else if (object instanceof PDFDict) {
      for (const [, value] of object.entries()) pending.push(value);
    } else if (object instanceof PDFArray) {
      pending.push(...object.asArray());
    }
  }
  for (const [ref] of context.enumerateIndirectObjects()) {
    if (!reached.has(ref)) context.delete(ref);
  }
}

// Removes every script from the copy: field and widget /AA, JavaScript /A
// actions on widgets and links, the AcroForm's calculation order /CO, a
// JavaScript /OpenAction, the document's /AA and named /JavaScript, and the
// XFA form, which carries its own scripts. The AcroForm fields stay, so the
// copy can still be filled in.
export function removeScripts(doc) {
  const { context, catalog } = doc;
  visitAll(context, (dict) => cleanDict(context, dict));
  const acroForm = catalog.lookup(name("AcroForm"));
  if (acroForm instanceof PDFDict) {
    acroForm.delete(name("CO"));
    acroForm.delete(name("XFA"));
    acroForm.set(name("NeedAppearances"), PDFBool.False);
  }
}

// bytes: the PDF as it was opened. values: PDF.js's stored values, a Map
// from annotation id to { value }. items: the added text and ticks (see
// added.js). Returns the bytes of the filled copy.
export async function fillCopy(bytes, values, items = []) {
  // pdf-lib can't write encrypted files, so they're refused here.
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true });
  if (doc.isEncrypted) {
    throw new FormSaveError("This PDF is protected, so a filled-in copy can't be saved here.");
  }
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const unwritable = [];
  fill(doc, values ?? new Map(), font, unwritable);
  drawAdded(doc, items, font, unwritable);
  if (unwritable.length > 0) {
    throw new FormSaveError(
      "Text in Hindi and some symbols, like ₹, can't be saved in a copy yet. " +
        `Check: ${unwritable.join(", ")}.`,
    );
  }
  removeScripts(doc);
  await doc.flush();
  dropUnreachable(doc.context);
  return doc.save({ updateFieldAppearances: false });
}
