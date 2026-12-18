// Writes Hindi, and any other text that needs shaping, into a PDF with pdf-lib
// (issue #78).
//
// HarfBuzz turns the text into glyphs and positions. We call its wasm files
// directly rather than through harfbuzzjs's JavaScript, which webpack 4 can't
// build. The app passes in the bytes of harfbuzz.wasm and the font, so this
// file never fetches anything itself.
//
// The font is embedded as a Type0 font (Identity-H, CIDFontType2) with only the
// glyphs the text uses. Copying the text out of the PDF has to give back what
// was typed, and the PDF has two ways of saying what that is:
// - ToUnicode says which letters each glyph code stands for. In Hindi, glyphs
//   aren't drawn in typing order: in "कि" the ि is drawn before the क. So each
//   cluster gets glyph codes of its own, and the cluster's letters are handed
//   to its glyphs in typing order, whatever each glyph looks like. Reading the
//   codes in drawing order then spells the cluster as it was typed. PDF.js
//   only uses this.
// - ActualText around each word, for readers that use it. A word is one span
//   with one TJ inside, so readers don't see a gap within the word. Spaces are
//   ordinary glyphs between the spans.

import { PDFHexString, PDFName, PDFNumber, PDFOperator, PDFString } from "pdf-lib";

const FONT_NAME = "NotoSansDevanagari-Regular";

// Glyphs that HarfBuzz gives no advance, like most marks, get at least this
// width instead, in font units. With a width of 0, copying from Chrome lost the
// space after a word ending in a mark ("में फ़ॉर्म" gave "मेंफ़ॉर्म"), and
// Preview added one inside a word after a mark ("कुमार" gave "कु मार"). PDF.js
// was right either way. The TJ adjustments take the extra width back, so
// nothing is drawn differently.
const MARK_WIDTH = 1;

function view(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function copyInto(hb, bytes) {
  const pointer = hb.malloc(bytes.length);
  new Uint8Array(hb.memory.buffer).set(bytes, pointer);
  return pointer;
}

// Shapes text with harfbuzz.wasm. Gives { shape, nominalGlyph, advance, upem,
// metrics }.
// shape(text) returns the clusters left to right:
// [{ text, glyphs: [{ gid, advance, dx, dy }] }], with positions in font units.
export async function loadShaper(shapeWasm, fontBytes) {
  let memory;
  const stop = () => {
    throw new Error("HarfBuzz stopped");
  };
  const { instance } = await WebAssembly.instantiate(shapeWasm, {
    env: {
      _emscripten_runtime_keepalive_clear() {},
      _setitimer_js: () => 0,
      _abort_js: stop,
      emscripten_resize_heap(size) {
        try {
          memory.grow(Math.ceil((size - memory.buffer.byteLength) / 65536));
          return 1;
        } catch {
          return 0;
        }
      },
    },
    wasi_snapshot_preview1: { proc_exit: stop },
  });
  const hb = instance.exports;
  memory = hb.memory;
  hb.__wasm_call_ctors();

  const fontPointer = copyInto(hb, fontBytes);
  // 2 is HB_MEMORY_MODE_WRITABLE: HarfBuzz uses the bytes where they are.
  const blob = hb.hb_blob_create(fontPointer, fontBytes.length, 2, 0, 0);
  const face = hb.hb_face_create(blob, 0);
  const font = hb.hb_font_create(face);
  const upem = hb.hb_face_get_upem(face);
  const glyphOut = hb.malloc(4);

  function nominalGlyph(codePoint) {
    if (!hb.hb_font_get_nominal_glyph(font, codePoint, glyphOut)) return 0;
    return new DataView(memory.buffer).getUint32(glyphOut, true);
  }

  function advance(gid) {
    return hb.hb_font_get_glyph_h_advance(font, gid);
  }

  function shape(text) {
    const buffer = hb.hb_buffer_create();
    const textPointer = hb.malloc(text.length * 2 + 2);
    let data = new DataView(memory.buffer);
    for (let i = 0; i < text.length; i++) {
      data.setUint16(textPointer + i * 2, text.charCodeAt(i), true);
    }
    hb.hb_buffer_add_utf16(buffer, textPointer, text.length, 0, text.length);
    hb.hb_buffer_guess_segment_properties(buffer);
    hb.hb_shape(font, buffer, 0, 0);

    const count = hb.hb_buffer_get_length(buffer);
    const infos = hb.hb_buffer_get_glyph_infos(buffer, 0);
    const positions = hb.hb_buffer_get_glyph_positions(buffer, 0);
    // Shaping can grow the memory, which replaces its buffer.
    data = new DataView(memory.buffer);
    const clusters = [];
    for (let i = 0; i < count; i++) {
      // hb_glyph_info_t and hb_glyph_position_t are both 20 bytes.
      const info = infos + i * 20;
      const position = positions + i * 20;
      const start = data.getUint32(info + 8, true);
      const last = clusters[clusters.length - 1];
      if (!last || last.start !== start) clusters.push({ start, glyphs: [] });
      clusters[clusters.length - 1].glyphs.push({
        gid: data.getUint32(info, true),
        advance: data.getInt32(position, true),
        dx: data.getInt32(position + 8, true),
        dy: data.getInt32(position + 12, true),
      });
    }
    hb.hb_buffer_destroy(buffer);
    hb.free(textPointer);

    return clusters.map((cluster, i) => ({
      text: text.slice(
        cluster.start,
        i + 1 < clusters.length ? clusters[i + 1].start : text.length,
      ),
      glyphs: cluster.glyphs,
    }));
  }

  return { shape, nominalGlyph, advance, upem, metrics: fontMetrics(fontBytes) };
}

// The tables of a TrueType font, by tag: { offset, length } in its bytes.
function readTables(fontBytes) {
  const data = view(fontBytes);
  const tables = {};
  for (let i = 0; i < data.getUint16(4); i++) {
    const record = 12 + i * 16;
    const tag = String.fromCharCode(...fontBytes.subarray(record, record + 4));
    tables[tag] = { offset: data.getUint32(record + 8), length: data.getUint32(record + 12) };
  }
  return tables;
}

// Makes a copy of the font that only has outlines for the glyphs in glyphIds,
// and for the glyphs those are built from. Every other glyph is still there,
// but empty, so glyph ids stay the same and the numbers HarfBuzz gave while
// shaping still work. Only the tables a PDF reader needs to draw glyphs by id
// are kept. This saves loading harfbuzz-subset.wasm, at the cost of about a
// kilobyte more in each saved PDF.
//
// The font has to be an unhinted TrueType font, like the Noto one in
// assets/hindi, as hinting instructions would need tables this leaves out.
export function subsetFont(fontBytes, glyphIds) {
  const data = view(fontBytes);
  const tables = readTables(fontBytes);
  const table = (tag) =>
    fontBytes.subarray(tables[tag].offset, tables[tag].offset + tables[tag].length);
  const longOffsets = data.getInt16(tables.head.offset + 50) === 1;
  const glyphCount = data.getUint16(tables.maxp.offset + 4);
  const glyf = table("glyf");
  const loca = view(table("loca"));
  const glyphAt = (gid) =>
    longOffsets
      ? glyf.subarray(loca.getUint32(gid * 4), loca.getUint32(gid * 4 + 4))
      : glyf.subarray(loca.getUint16(gid * 2) * 2, loca.getUint16(gid * 2 + 2) * 2);

  // Glyph 0 is the one shown for anything missing. A composite glyph, with a
  // negative number of contours, is built from others, which are kept too. A
  // Set visits what's added to it during the loop, so this follows them all.
  const keep = new Set([0, ...glyphIds]);
  for (const gid of keep) {
    const glyph = glyphAt(gid);
    if (glyph.length === 0 || view(glyph).getInt16(0) >= 0) continue;
    const parts = view(glyph);
    const MORE_COMPONENTS = 0x20;
    let flags;
    let at = 10;
    do {
      flags = parts.getUint16(at);
      keep.add(parts.getUint16(at + 2));
      // The arguments are two words or two bytes, then an optional scale of
      // one, two or four numbers.
      at += 4 + (flags & 0x1 ? 4 : 2);
      if (flags & 0x8) at += 2;
      else if (flags & 0x40) at += 4;
      else if (flags & 0x80) at += 8;
    } while (flags & MORE_COMPONENTS);
  }

  // The new glyf table, and a loca table with long offsets pointing into it.
  const newLoca = new Uint8Array((glyphCount + 1) * 4);
  const kept = [];
  let size = 0;
  for (let gid = 0; gid < glyphCount; gid++) {
    view(newLoca).setUint32(gid * 4, size);
    if (!keep.has(gid)) continue;
    const glyph = glyphAt(gid);
    kept.push([size, glyph]);
    size += padded(glyph.length);
  }
  view(newLoca).setUint32(glyphCount * 4, size);
  const newGlyf = new Uint8Array(size);
  for (const [at, glyph] of kept) newGlyf.set(glyph, at);

  // head says the offsets are long, and its checksum is worked out at the end.
  const head = table("head").slice();
  view(head).setInt16(50, 1);
  view(head).setUint32(8, 0);

  return buildFont({
    glyf: newGlyf,
    head,
    hhea: table("hhea"),
    hmtx: table("hmtx"),
    loca: newLoca,
    maxp: table("maxp"),
  });
}

function padded(length) {
  return (length + 3) & ~3;
}

function checksum(bytes) {
  const data = view(bytes);
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 4) sum = (sum + data.getUint32(i)) >>> 0;
  return sum;
}

// Puts tables together into a TrueType font file.
function buildFont(tables) {
  const tags = Object.keys(tables).sort();
  const headerSize = 12 + tags.length * 16;
  const file = new Uint8Array(
    tags.reduce((total, tag) => total + padded(tables[tag].length), headerSize),
  );
  const data = view(file);
  const power = 2 ** Math.floor(Math.log2(tags.length));
  data.setUint32(0, 0x00010000);
  data.setUint16(4, tags.length);
  data.setUint16(6, power * 16);
  data.setUint16(8, Math.log2(power));
  data.setUint16(10, tags.length * 16 - power * 16);

  let offset = headerSize;
  tags.forEach((tag, i) => {
    const record = 12 + i * 16;
    for (let j = 0; j < 4; j++) file[record + j] = tag.charCodeAt(j);
    file.set(tables[tag], offset);
    data.setUint32(
      record + 4,
      checksum(file.subarray(offset, offset + padded(tables[tag].length))),
    );
    data.setUint32(record + 8, offset);
    data.setUint32(record + 12, tables[tag].length);
    offset += padded(tables[tag].length);
  });

  // checkSumAdjustment in head makes the whole file add up to 0xB1B0AFBA.
  const headOffset = data.getUint32(12 + tags.indexOf("head") * 16 + 8);
  data.setUint32(headOffset + 8, (0xb1b0afba - checksum(file)) >>> 0);
  return file;
}

// The font's box and vertical metrics, scaled to 1000 units, for its
// FontDescriptor. Read from the whole font, as the subset has no OS/2 table.
function fontMetrics(fontBytes) {
  const data = view(fontBytes);
  const tables = {};
  for (const [tag, { offset }] of Object.entries(readTables(fontBytes))) tables[tag] = offset;
  const head = tables.head;
  const scale = 1000 / data.getUint16(head + 18);
  const at = (offset) => Math.round(data.getInt16(offset) * scale);
  const os2 = tables["OS/2"];
  return {
    bbox: [at(head + 36), at(head + 38), at(head + 40), at(head + 42)],
    ascent: at(tables.hhea + 4),
    descent: at(tables.hhea + 6),
    // sCapHeight is in OS/2 version 2 and later.
    capHeight: os2 !== undefined && data.getUint16(os2) >= 2 ? at(os2 + 88) : at(tables.hhea + 4),
  };
}

function hex4(n) {
  return n.toString(16).padStart(4, "0").toUpperCase();
}

function utf16Hex(text) {
  let out = "";
  for (let i = 0; i < text.length; i++) out += hex4(text.charCodeAt(i));
  return out;
}

function round(n) {
  return Math.round(n * 1000) / 1000;
}

// Draws shaped text into a pdf-lib document with one embedded font. Call
// draw() for every piece of text, then subset the font to glyphIds and pass
// the result to finish() once, before saving.
export function createShapedFont(doc, shaper) {
  const { context } = doc;
  const fontRef = context.nextRef();
  const glyphIds = new Set();
  // Glyph code -> { gid, text, width }. Codes start at 1.
  const codes = new Map();
  const clusterCodes = new Map();
  const fontNames = new Map();

  // The codes for a cluster. The same letters shaped the same way share them.
  function codesFor({ text, glyphs }) {
    const key = `${text}|${glyphs.map((g) => g.gid).join(",")}`;
    if (!clusterCodes.has(key)) {
      const letters = Array.from(text);
      clusterCodes.set(
        key,
        glyphs.map((glyph, i) => {
          glyphIds.add(glyph.gid);
          // One letter per glyph in typing order, and the rest on the last
          // glyph. A glyph with no letter left gets a zero width space, as an
          // empty ToUnicode entry isn't allowed.
          const part = i === glyphs.length - 1 ? letters.slice(i).join("") : letters[i] || "";
          const code = codes.size + 1;
          codes.set(code, {
            gid: glyph.gid,
            text: part || "​",
            width:
              glyph.advance === 0 ? Math.max(MARK_WIDTH, -glyph.dx) : shaper.advance(glyph.gid),
          });
          return code;
        }),
      );
    }
    return clusterCodes.get(key);
  }

  function fontNameOn(page) {
    if (!fontNames.has(page.ref)) {
      fontNames.set(page.ref, page.node.newFontDictionary("Shaped", fontRef));
    }
    return fontNames.get(page.ref);
  }

  // Draws text with its baseline starting at (x, y), in points.
  function draw(page, text, { x, y, size }) {
    const toThousandths = 1000 / shaper.upem;

    // Words, and the runs of spaces between them. The text always ends with a
    // space, outside the words' ActualText, so that what's drawn next, like
    // the next filled-in box, doesn't join on to it when copied. Acrobat uses
    // only the ActualText and the spaces between, not where text is drawn.
    // A space draws nothing.
    const runs = [];
    for (const cluster of shaper.shape(/\s$/.test(text) ? text : `${text} `)) {
      const space = /^\s+$/.test(cluster.text);
      const last = runs[runs.length - 1];
      if (!last || space || last.space) runs.push({ space, clusters: [] });
      runs[runs.length - 1].clusters.push(cluster);
    }

    const ops = [
      PDFOperator.of("q"),
      PDFOperator.of("BT"),
      PDFOperator.of("Tf", [fontNameOn(page), PDFNumber.of(size)]),
      PDFOperator.of(
        "Tm",
        [1, 0, 0, 1, x, y].map((n) => PDFNumber.of(n)),
      ),
    ];
    for (const { space, clusters } of runs) {
      if (!space) {
        const actualText = clusters.map((c) => c.text).join("");
        ops.push(
          PDFOperator.of("BDC", [
            PDFName.of("Span"),
            context.obj({ ActualText: PDFHexString.fromText(actualText) }),
          ]),
        );
      }

      // TJ numbers move the next glyph left by thousandths of the font size.
      let parts = [];
      let glyphCodes = "";
      let move = 0;
      let rise = 0;
      const endCodes = () => {
        if (glyphCodes) parts.push(PDFHexString.of(glyphCodes));
        glyphCodes = "";
      };
      const addMove = () => {
        if (Math.abs(move) > 1e-6) {
          endCodes();
          parts.push(PDFNumber.of(round(move)));
        }
        move = 0;
      };
      const endTJ = () => {
        endCodes();
        if (parts.length) ops.push(PDFOperator.of("TJ", [context.obj(parts)]));
        parts = [];
      };

      for (const cluster of clusters) {
        const clusterCodeList = codesFor(cluster);
        cluster.glyphs.forEach((glyph, i) => {
          // A glyph raised or lowered needs its own rise, which ends the TJ.
          // HarfBuzz rarely does this in Devanagari.
          if (glyph.dy !== rise) {
            endTJ();
            ops.push(PDFOperator.of("Ts", [PDFNumber.of(round((glyph.dy / shaper.upem) * size))]));
            rise = glyph.dy;
          }
          move -= glyph.dx * toThousandths;
          addMove();
          const code = clusterCodeList[i];
          glyphCodes += hex4(code);
          // The PDF moves on by the glyph's width. This takes it to where
          // HarfBuzz says the next glyph goes instead.
          move = (codes.get(code).width - glyph.advance + glyph.dx) * toThousandths;
        });
      }
      addMove();
      endTJ();
      if (rise) ops.push(PDFOperator.of("Ts", [PDFNumber.of(0)]));
      if (!space) ops.push(PDFOperator.of("EMC"));
    }
    ops.push(PDFOperator.of("ET"), PDFOperator.of("Q"));
    page.pushOperators(...ops);
  }

  // Adds the font to the document. fontFile is the font with only glyphIds,
  // as subsetFont() makes it.
  function finish(fontFile) {
    const toThousandths = 1000 / shaper.upem;
    const entries = Array.from(codes).sort((a, b) => a[0] - b[0]);

    const lines = entries.map(([code, entry]) => `<${hex4(code)}> <${utf16Hex(entry.text)}>`);
    let blocks = "";
    // A bfchar block can have at most 100 entries.
    for (let i = 0; i < lines.length; i += 100) {
      const block = lines.slice(i, i + 100);
      blocks += `${block.length} beginbfchar\n${block.join("\n")}\nendbfchar\n`;
    }
    const toUnicode = [
      "/CIDInit /ProcSet findresource begin",
      "12 dict begin",
      "begincmap",
      "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
      "/CMapName /Adobe-Identity-UCS def",
      "/CMapType 2 def",
      "1 begincodespacerange",
      "<0000> <FFFF>",
      "endcodespacerange",
      `${blocks}endcmap`,
      "CMapName currentdict /CMap defineresource pop",
      "end",
      "end",
    ].join("\n");

    // Glyph code -> glyph id, two bytes each.
    const toGlyph = new Uint8Array((codes.size + 1) * 2);
    for (const [code, entry] of entries) {
      toGlyph[code * 2] = entry.gid >> 8;
      toGlyph[code * 2 + 1] = entry.gid & 255;
    }
    const widths = [];
    for (const [code, entry] of entries) {
      widths.push(code, [round(entry.width * toThousandths)]);
    }

    // A subset font's name starts with six capital letters and a plus.
    const baseFont = `ABCDEF+${FONT_NAME}`;
    const { metrics } = shaper;
    const descriptor = context.register(
      context.obj({
        Type: "FontDescriptor",
        FontName: baseFont,
        // Symbolic: the glyphs aren't in a standard character set.
        Flags: 4,
        FontBBox: metrics.bbox,
        ItalicAngle: 0,
        Ascent: metrics.ascent,
        Descent: metrics.descent,
        CapHeight: metrics.capHeight,
        // Not in the font. Readers only use it to make up a font if the
        // embedded one fails.
        StemV: 80,
        FontFile2: context.register(context.flateStream(fontFile, { Length1: fontFile.length })),
      }),
    );
    const cidFont = context.register(
      context.obj({
        Type: "Font",
        Subtype: "CIDFontType2",
        BaseFont: baseFont,
        CIDSystemInfo: {
          Registry: PDFString.of("Adobe"),
          Ordering: PDFString.of("Identity"),
          Supplement: 0,
        },
        FontDescriptor: descriptor,
        DW: 0,
        W: widths,
        CIDToGIDMap: context.register(context.flateStream(toGlyph)),
      }),
    );
    context.assign(
      fontRef,
      context.obj({
        Type: "Font",
        Subtype: "Type0",
        BaseFont: baseFont,
        Encoding: "Identity-H",
        DescendantFonts: [cidFont],
        ToUnicode: context.register(context.flateStream(toUnicode)),
      }),
    );
  }

  return { draw, finish, glyphIds };
}
