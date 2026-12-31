// Print the notices in backend/tests/tables/browser/notices/ to PDF.
//
//     cd viewer && npm ci && npx playwright install chromium && cd ..
//     node scripts/make_browser_notices.mjs
//     python scripts/make_samples.py   # copies the labels into tables/labels.json
//
// These notices have tables without full lines, or look as if they have a table
// and don't. A browser lays text out differently from fpdf2 and Word, so the
// table code isn't measured only on notices drawn one way.
//
// Each notice is a JSON file with `about`, `tune` (false if it is kept aside: don't
// look at it while changing the rules in tables.py), `style` (extra CSS), and
// blocks: {"html": ...} or {"table": {...}}. A table has the same `rows` as in
// tables/notices/, plus `id`, `class`, `features` and `borders`. `breakAfterRow`
// ends the page after that many body rows. Its label is written from the same
// rows that draw it. A notice drawn with <pre> has its table's label in `labels`.

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const viewer = process.env.PLAYWRIGHT_FROM ?? join(root, "viewer");
const { chromium } = createRequire(join(viewer, "package.json"))("playwright");
const folder = join(root, "backend", "tests", "tables", "browser");

const CSS = `
body { font: 14px/1.45 Arial; margin: 0 }
h1 { font-size: 17px; text-align: center; margin: 0 0 4px }
h2 { font-size: 15px; text-align: center; margin: 14px 0; text-transform: uppercase }
.ref { display: flex; justify-content: space-between; font-size: 13px }
.foot { margin-top: 28px; text-align: right }
table { border-collapse: collapse; margin: 14px 0; width: 100% }
th, td { text-align: left; vertical-align: top; padding: 2px 12px 2px 0; white-space: pre-line }
.under-heading thead tr:last-child th { border-bottom: 1px solid #000 }
.between-rows tr { border-bottom: 1px solid #999 }
.plain th { font-weight: 400 }
.numbers-right td + td, .numbers-right th + th { text-align: right }
.middle th, .middle td { vertical-align: middle }
.side { display: flex; gap: 40px }
.side > div { flex: 1 }
.columns { column-count: 2; column-gap: 28px; text-align: justify }
.columns p:first-child { margin-top: 0 }
`;

const textOf = (cell) => (typeof cell === "string" ? cell : cell.text);

/** The full grid, a merged cell's text in every place it covers, and the merged cells. */
function expand(rows) {
  const grid = rows.map(() => []);
  const spans = [];
  rows.forEach((row, r) => {
    let c = 0;
    for (const cell of row) {
      while (grid[r][c] !== undefined) c += 1;
      const { rowspan = 1, colspan = 1 } = typeof cell === "string" ? {} : cell;
      if (rowspan > 1 || colspan > 1)
        spans.push({ row: r, col: c, rowspan, colspan });
      for (let y = r; y < r + rowspan; y += 1)
        for (let x = c; x < c + colspan; x += 1)
          grid[y][x] = textOf(cell).split(/\s+/).join(" ").trim();
      c += colspan;
    }
  });
  return { grid, spans };
}

function tableHtml(table) {
  const { rows, headingRows = 1, breakAfterRow, repeatHeading } = table;
  const line = (row, tag) =>
    `<tr>${row
      .map((cell) => {
        const { rowspan = 1, colspan = 1 } =
          typeof cell === "string" ? {} : cell;
        return `<${tag} rowspan="${rowspan}" colspan="${colspan}">${textOf(cell)}</${tag}>`;
      })
      .join("")}</tr>`;
  const head = `<thead>${rows
    .slice(0, headingRows)
    .map((row) => line(row, "th"))
    .join("")}</thead>`;
  const body = rows.slice(headingRows).map((row) => line(row, "td"));
  const widths = (table.widths ?? [])
    .map((w) => `<col style="width:${w}">`)
    .join("");
  const draw = (heading, lines, last) =>
    `<table class="${table.class ?? ""}" style="${table.style ?? ""}${last ? "" : ";break-after:page"}">` +
    `<colgroup>${widths}</colgroup>${heading}<tbody>${lines.join("")}</tbody></table>`;
  if (!breakAfterRow) return draw(head, body, true);
  return (
    draw(head, body.slice(0, breakAfterRow), false) +
    draw(repeatHeading ? head : "", body.slice(breakAfterRow), true)
  );
}

function label(table) {
  const {
    rows,
    headingRows = 1,
    breakAfterRow,
    repeatHeading,
    page = 1,
  } = table;
  const { grid, spans } = expand(rows);
  const split = breakAfterRow ? headingRows + breakAfterRow : rows.length;
  const pageRows = [{ page, from: 0, to: split }];
  if (breakAfterRow)
    pageRows.push({ page: page + 1, from: split, to: rows.length });
  return {
    id: table.id,
    pages: pageRows.map((p) => p.page),
    borders: table.borders ?? "none",
    features: [...(table.features ?? [])].sort(),
    headingRows,
    rows: grid,
    spans,
    pageRows,
    ...(breakAfterRow ? { headingRepeated: Boolean(repeatHeading) } : {}),
  };
}

const browser = await chromium.launch({
  channel: process.env.PLAYWRIGHT_CHANNEL,
});
const page = await browser.newPage();
const documents = [];
for (const file of readdirSync(join(folder, "notices")).sort()) {
  const notice = JSON.parse(
    readFileSync(join(folder, "notices", file), "utf8"),
  );
  const tables = notice.blocks.filter((b) => b.table).map((b) => b.table);
  const body = notice.blocks
    .map((b) => (b.table ? tableHtml(b.table) : b.html))
    .join("\n");
  const plain = notice.bare
    ? body
    : `<h1>Indian Institute of Technology Roorkee</h1>
       <div class="ref"><span>No. ${notice.ref}</span><span>Dated: ${notice.dated}</span></div>
       <h2>${notice.title}</h2>${body}
       <div class="foot"><b>${notice.from}</b><br>IIT Roorkee</div>`;
  await page.setContent(
    `<title>${notice.title}</title><style>${CSS}${notice.style ?? ""}</style>${plain}`,
  );
  const name = file.replace(/\.json$/, ".pdf");
  await page.pdf({
    path: join(folder, name),
    format: "A4",
    margin: { top: "18mm", bottom: "18mm", left: "20mm", right: "20mm" },
  });
  const labels = [...tables, ...(notice.labels ?? [])].map(label);
  documents.push({
    file: `backend/tests/tables/browser/${name}`,
    pageCount: Math.max(
      notice.pageCount ?? 1,
      ...labels.flatMap((t) => t.pages),
    ),
    tune: notice.tune,
    tables: labels,
  });
}
await browser.close();
writeFileSync(
  join(folder, "labels.json"),
  `${JSON.stringify({ documents }, null, 2)}\n`,
);
console.log(`${documents.length} notices`);
