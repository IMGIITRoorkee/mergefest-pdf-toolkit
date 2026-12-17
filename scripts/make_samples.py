"""Regenerate the made-up notices in samples/.

    pip install fpdf2 pillow
    python scripts/make_samples.py

Everything in these notices is invented. Real notices only go in the test set
if they were already published to all students (see CONTRIBUTING.md).

It also draws the notices described in backend/tests/tables/notices/*.json,
which are only for measuring table extraction, into backend/tests/tables/pdfs/,
and writes backend/tests/tables/labels.json with what every table in every
notice really contains. A label is written from the same rows that draw its
table, so the two can't disagree.

The PDFs in backend/tests/tables/word/ were exported from Word by hand, so that
not every table is drawn by fpdf2. They are never rewritten here; their labels,
in word/labels.json, are copied into labels.json.
"""

import io
import json
import random
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

from fpdf import FPDF
from fpdf.fonts import FontFace
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "samples"
TABLES = ROOT / "backend" / "tests" / "tables"
TABLE_NOTICES = TABLES / "notices"
TABLE_PDFS = TABLES / "pdfs"
WORD_LABELS = TABLES / "word" / "labels.json"
CREATED = datetime(2026, 12, 1, tzinfo=timezone.utc)
FOOTER = "Sample notice for pdf-toolkit. Made up for testing; not a real notice."


@dataclass
class Span:
    """A table cell that covers more than one row or column."""

    text: str
    rowspan: int = 1
    colspan: int = 1


def place(rows):
    """Where each cell of a table drawn from `rows` lands in the full grid.

    Returns {(row, column): text} for every position, and the merged cells as
    a list of {"row", "col", "rowspan", "colspan"}.
    """
    taken, spans = {}, []
    for r, row in enumerate(rows):
        c = 0
        for cell in row:
            cell = cell if isinstance(cell, Span) else Span(cell)
            while (r, c) in taken:
                c += 1
            if cell.rowspan > 1 or cell.colspan > 1:
                spans.append({"row": r, "col": c, "rowspan": cell.rowspan, "colspan": cell.colspan})
            for dr in range(cell.rowspan):
                for dc in range(cell.colspan):
                    taken[(r + dr, c + dc)] = " ".join(cell.text.split())
            c += cell.colspan
    return taken, spans


def expand(rows):
    """The table as a full grid: a merged cell's text is repeated in every
    row and column it covers, and line breaks inside a cell become spaces."""
    taken, _ = place(rows)
    width = max(c for _, c in taken) + 1
    return [[taken.get((r, c), "") for c in range(width)] for r in range(len(rows))]


class Notice(FPDF):
    def __init__(self, office):
        super().__init__(format="A4")
        self.office = office
        self.tables = []
        self.set_margins(22, 20, 22)
        self.set_auto_page_break(True, margin=24)
        self.set_creation_date(CREATED)
        self.set_creator("scripts/make_samples.py")

    def header(self):
        self.set_font("Helvetica", "B", 13)
        self.cell(
            0, 7, "Indian Institute of Technology Roorkee", align="C", new_x="LMARGIN", new_y="NEXT"
        )
        self.set_font("Helvetica", "", 11)
        self.cell(0, 6, self.office, align="C", new_x="LMARGIN", new_y="NEXT")
        self.line(22, self.get_y() + 2, 188, self.get_y() + 2)
        self.ln(8)

    def footer(self):
        self.set_y(-16)
        self.set_font("Helvetica", "I", 8)
        self.set_text_color(110)
        self.cell(0, 5, FOOTER, align="L")
        self.cell(0, 5, f"Page {self.page_no()} of {{nb}}", align="R")
        self.set_text_color(0)

    def ref_line(self, ref, date):
        self.set_font("Helvetica", "", 10)
        self.cell(0, 6, f"No. {ref}", new_x="RIGHT")
        self.cell(0, 6, f"Dated: {date}", align="R", new_x="LMARGIN", new_y="NEXT")
        self.ln(4)

    def heading(self, text):
        self.set_font("Helvetica", "BU", 12)
        self.cell(0, 8, text.upper(), align="C", new_x="LMARGIN", new_y="NEXT")
        self.ln(3)

    def para(self, text):
        self.set_font("Helvetica", "", 11)
        self.multi_cell(0, 6, text, new_x="LMARGIN", new_y="NEXT")
        self.ln(2.5)

    def numbered(self, items):
        self.set_font("Helvetica", "", 11)
        for i, item in enumerate(items, start=1):
            self.cell(8, 6, f"{i}.")
            self.multi_cell(0, 6, item, new_x="LMARGIN", new_y="NEXT")
            self.ln(1)
        self.ln(2)

    def grid(self, rows, widths, label=None, borders="ALL", features=(), heading_rows=1, **kw):
        """Draw a table that fits on the current page, and label it."""
        page = self.page_no()
        self._draw(rows, widths, borders, heading_rows, **kw)
        self._label(label, rows, heading_rows, borders, features, [(page, 0, len(rows))])
        self.ln(4)

    def continued_grid(
        self, label, heading, body, widths, split, repeat_heading, features=(), **kw
    ):
        """Draw a table whose first `split` body rows end the current page and
        whose other rows go on the next, with or without the heading again."""
        page = self.page_no()
        self._draw(heading + body[:split], widths, "ALL", len(heading), **kw)
        self.add_page()
        rest = (heading if repeat_heading else []) + body[split:]
        self._draw(rest, widths, "ALL", len(heading) if repeat_heading else 0, **kw)
        h = len(heading)
        pages = [(page, 0, h + split), (page + 1, h + split, h + len(body))]
        features = [*features, "continued" if repeat_heading else "continued-no-heading"]
        self._label(label, heading + body, h, "ALL", features, pages, repeat_heading)
        self.ln(4)

    def _draw(
        self,
        rows,
        widths,
        borders,
        heading_rows,
        size=10,
        align="LEFT",
        line_height=6,
        heading_style=None,
    ):
        self.set_font("Helvetica", "", size)
        page = self.page_no()
        options = {}
        if heading_style is not None:
            options["headings_style"] = heading_style
        if heading_rows != 1:
            options["num_heading_rows"] = heading_rows
        if heading_rows == 0:
            options["first_row_as_headings"] = False
        if borders != "ALL":
            options["borders_layout"] = borders
        with super().table(
            col_widths=widths, text_align=align, line_height=line_height, **options
        ) as t:
            for row in rows:
                cells = t.row()
                for cell in row:
                    if isinstance(cell, Span):
                        cells.cell(cell.text, rowspan=cell.rowspan, colspan=cell.colspan)
                    else:
                        cells.cell(cell)
        if self.page_no() != page:
            raise RuntimeError(f"A table on page {page} ran onto the next page; make it shorter.")

    def _label(self, label, rows, heading_rows, borders, features, pages, repeated=None):
        if label is None:
            return
        entry = {
            "id": label,
            "pages": sorted({p for p, _, _ in pages}),
            "borders": borders.lower().replace("_", "-"),
            "features": sorted(set(features)),
            "headingRows": heading_rows,
            "rows": expand(rows),
            "spans": place(rows)[1],
            # Which rows of `rows` are drawn on which page.
            "pageRows": [{"page": p, "from": a, "to": b} for p, a, b in pages],
        }
        if repeated is not None:
            entry["headingRepeated"] = repeated
        self.tables.append(entry)

    def box(self, text):
        """A bold paragraph with a line all round it, which is not a table."""
        self.set_font("Helvetica", "B", 11)
        top = self.get_y()
        self.set_x(28)
        self.multi_cell(154, 6, text, new_x="LMARGIN", new_y="NEXT")
        self.rect(25, top - 3, 160, self.get_y() - top + 6)
        self.ln(8)

    def signature(self, name, post):
        self.ln(6)
        self.set_font("Helvetica", "B", 11)
        self.cell(0, 6, name, align="R", new_x="LMARGIN", new_y="NEXT")
        self.set_font("Helvetica", "", 10)
        self.cell(0, 5, post, align="R", new_x="LMARGIN", new_y="NEXT")


# What every notice really contains, for backend/tests/tables/labels.json.
LABELS = []


def save(pdf, name, title, dated, folder=OUT):
    pdf.set_title(title)
    pdf.output(folder / name)
    LABELS.append(
        {
            "file": (folder / name).relative_to(ROOT).as_posix(),
            "pageCount": pdf.pages_count,
            "tables": getattr(pdf, "tables", []),
        }
    )
    return {"file": name, "title": title, "date": dated, "pageCount": pdf.pages_count}


def exam_schedule():
    pdf = Notice("Academic Affairs Office")
    pdf.add_page()
    pdf.ref_line("AAO/2026/EXAM/418", "28 November 2026")
    pdf.heading("End semester examination schedule, autumn semester 2026-27")
    pdf.para(
        "The end semester examinations for all UG and PG courses of the autumn semester "
        "2026-27 will be held from 12 December 2026 to 22 December 2026. Students must "
        "check the slot of every course they are registered for. Clashes, if any, must be "
        "reported to the Academic Affairs Office by 5 December 2026."
    )
    rows = [("Date", "Forenoon (09:30-12:30)", "Afternoon (14:30-17:30)")]
    days = [
        ("12 Dec 2026", "Slot A1, A2", "Slot B1"),
        ("13 Dec 2026", "Slot C1", "Slot D1, D2"),
        ("15 Dec 2026", "Slot E1", "Slot F1"),
        ("16 Dec 2026", "Slot G1, G2", "Slot H1"),
        ("17 Dec 2026", "Slot A3", "Slot B2, B3"),
        ("19 Dec 2026", "Slot C2", "Slot D3"),
        ("20 Dec 2026", "Slot E2, E3", "Slot F2"),
        ("22 Dec 2026", "Slot G3", "Slot H2, H3"),
    ]
    pdf.grid(rows + days, (40, 63, 63), label="exam-slots")
    pdf.heading("Instructions for students")
    pdf.numbered(
        [
            "Carry your institute identity card to every examination. Students without it "
            "will not be allowed into the examination hall.",
            "Report to the examination hall 15 minutes before the start of the examination.",
            "Mobile phones, smart watches and other electronic devices are not allowed inside "
            "the hall, even if switched off.",
            "Students with a medical emergency must inform the course coordinator and submit "
            "a medical certificate within three days of the missed examination.",
            "Seating plans will be put up outside each lecture hall complex one day before "
            "each examination.",
        ]
    )
    pdf.add_page()
    pdf.heading("Make-up examinations")
    pdf.para(
        "Make-up examinations for students who miss an end semester examination for a "
        "genuine reason will be held on 4 and 5 January 2027. Applications with supporting "
        "documents must reach the Academic Affairs Office by 26 December 2026. Late "
        "applications will not be considered."
    )
    pdf.para(
        "Grades for the autumn semester will be visible on the academic portal by "
        "10 January 2027. The spring semester begins on 5 January 2027 with registration "
        "on the same day."
    )
    pdf.signature("Assistant Registrar (Academics)", "For Dean, Academic Affairs")
    return save(
        pdf,
        "exam-schedule-autumn-2026.pdf",
        "End semester examination schedule, autumn 2026-27",
        "2026-11-28",
    )


def hostel_fee():
    pdf = Notice("Office of the Chief Warden")
    pdf.add_page()
    pdf.ref_line("CW/FEE/2026/77", "1 December 2026")
    pdf.heading("Payment of hostel and mess fee for the spring semester")
    pdf.para(
        "All residents of the bhawans are informed that the hostel and mess fee for the "
        "spring semester 2026-27 must be paid online through the institute fee portal. "
        "The last date for payment without fine is 20 December 2026."
    )
    pdf.grid(
        [
            ("Item", "Amount (Rs.)"),
            ("Hostel seat rent", "12,500"),
            ("Mess advance", "24,000"),
            ("Electricity and water", "3,200"),
            ("Bhawan maintenance", "1,800"),
            ("Total", "41,500"),
        ],
        (110, 56),
        label="hostel-fee",
    )
    pdf.para(
        "A late fine of Rs. 100 per day will be charged from 21 December 2026 to "
        "31 December 2026. Residents who have not paid by 31 December 2026 will not be "
        "allotted a room for the spring semester."
    )
    pdf.para(
        "Students who have applied for a fee waiver should wait for the result of their "
        "application before paying. Queries may be sent to the bhawan office."
    )
    pdf.signature("Chief Warden", "IIT Roorkee")
    return save(
        pdf,
        "hostel-fee-spring-2027.pdf",
        "Hostel and mess fee for the spring semester",
        "2026-12-01",
    )


def placement_registration():
    pdf = Notice("Training and Placement Cell")
    pdf.add_page()
    pdf.ref_line("TPC/2026/REG/12", "3 December 2026")
    pdf.heading("Registration for the summer internship season 2027")
    pdf.para(
        "Pre-final year students of B.Tech., B.Arch., Integrated M.Tech. and Integrated "
        "M.Sc. programmes who wish to take part in the summer internship season 2027 must "
        "register on the placement portal."
    )
    pdf.numbered(
        [
            "Registration opens on 8 December 2026 at 10:00 and closes on 18 December 2026 "
            "at 23:59. The portal will not accept registrations after that.",
            "Upload your resume in the format given on the portal. Each student may upload "
            "at most three resumes.",
            "A pre-placement talk on how the season works will be held on 16 December 2026 "
            "at 18:00 in the Convocation Hall. Attendance is compulsory for first-time "
            "registrants.",
            "Online assessments for the first set of companies are expected from 6 January 2027.",
        ]
    )
    pdf.para(
        "Students who registered for the previous season need to update their CGPA and "
        "resume but do not need to register again."
    )
    pdf.signature("Head, Training and Placement", "IIT Roorkee")
    return save(
        pdf,
        "internship-registration-2027.pdf",
        "Registration for the summer internship season 2027",
        "2026-12-03",
    )


def library_rules():
    pdf = Notice("Mahatma Gandhi Central Library")
    pdf.add_page()
    pdf.ref_line("MGCL/2026/GEN/5", "25 November 2026")
    pdf.heading("Library rules and services for students")
    sections = [
        (
            "Membership",
            "All registered students are members of the library. The institute identity "
            "card is the library card. Members must not lend their card to anyone else.",
        ),
        (
            "Borrowing",
            "UG students may borrow four books and PG students six books at a time, each "
            "for fourteen days. A book may be renewed twice if nobody has reserved it. "
            "Reference books, theses and journals cannot be borrowed.",
        ),
        (
            "Overdue books",
            "A fine of Rs. 2 per book per day is charged for overdue books. Members with "
            "unpaid fines cannot borrow more books. Fines must be cleared before the "
            "no-dues certificate is issued at the end of the programme.",
        ),
        (
            "Lost books",
            "A lost book must be replaced with a copy of the same or a later edition, or "
            "paid for at twice its current price, along with any overdue fine.",
        ),
        (
            "Reading halls",
            "The ground floor reading hall is open round the clock during the examination "
            "weeks. Silence must be kept in all reading halls. Food is not allowed beyond "
            "the entrance lobby.",
        ),
        (
            "E-resources",
            "Journals, standards and e-books subscribed by the library can be read from the "
            "campus network, or from outside through the remote access service using the "
            "institute email ID.",
        ),
        (
            "Inter-library loan",
            "Books not in the collection can be requested from other libraries through the "
            "circulation desk. Requests usually take two to three weeks.",
        ),
        (
            "Book suggestions",
            "Students may suggest books for purchase through the form on the library "
            "website. Suggestions are reviewed by the library committee every month.",
        ),
    ]
    for heading, body in sections:
        pdf.set_font("Helvetica", "B", 11)
        pdf.cell(0, 7, heading, new_x="LMARGIN", new_y="NEXT")
        pdf.para(body)
    pdf.signature("Librarian", "Mahatma Gandhi Central Library")
    return save(pdf, "library-rules.pdf", "Library rules and services for students", "2026-11-25")


def scanned_timings():
    """An image-only PDF, like a notice that was printed, signed and scanned."""
    rng = random.Random(7)
    width, height = 1240, 1754  # A4 at 150 dpi
    img = Image.new("L", (width, height), 246)
    draw = ImageDraw.Draw(img)
    big = ImageFont.load_default(size=34)
    body = ImageFont.load_default(size=27)

    y = 130
    for text, font in [
        ("Indian Institute of Technology Roorkee", big),
        ("Sports Section", body),
    ]:
        w = draw.textlength(text, font=font)
        draw.text(((width - w) / 2, y), text, fill=25, font=font)
        y += 52
    draw.line((150, y + 10, width - 150, y + 10), fill=40, width=3)
    y += 60
    draw.text((150, y), "No. SPO/2026/31", fill=30, font=body)
    draw.text((width - 470, y), "Dated: 2 December 2026", fill=30, font=body)
    y += 90
    title = "WINTER TIMINGS OF THE SWIMMING POOL AND GYM"
    w = draw.textlength(title, font=body)
    draw.text(((width - w) / 2, y), title, fill=20, font=body)
    y += 80
    lines = [
        "From 7 December 2026 the sports facilities will follow winter timings:",
        "",
        "    Swimming pool: 07:00 to 09:00 and 16:00 to 19:00",
        "    Gymnasium: 06:00 to 10:00 and 15:00 to 21:30",
        "    Badminton hall: 06:00 to 22:00",
        "",
        "The swimming pool will stay closed on Mondays for cleaning.",
        "Students must carry their identity card and sports membership",
        "card. Guests are not allowed during the winter session.",
        "",
        "These timings remain in force until 28 February 2027.",
    ]
    for line in lines:
        draw.text((150, y), line, fill=30, font=body)
        y += 46
    draw.text((width - 420, y + 120), "Sports Officer", fill=30, font=body)
    draw.text((150, height - 120), FOOTER, fill=90, font=ImageFont.load_default(size=19))

    for _ in range(2500):
        x, y = rng.randrange(width), rng.randrange(height)
        img.putpixel((x, y), rng.randrange(120, 200))
    img = img.rotate(0.7, resample=Image.BICUBIC, fillcolor=246).filter(
        ImageFilter.GaussianBlur(0.6)
    )

    scan = io.BytesIO()
    img.save(scan, format="JPEG", quality=70)

    pdf = FPDF(format="A4")
    pdf.set_creation_date(CREATED)
    pdf.set_creator("scripts/make_samples.py")
    pdf.add_page()
    pdf.image(scan, x=0, y=0, w=210, h=297)
    return save(
        pdf,
        "sports-winter-timings-scan.pdf",
        "Winter timings of the swimming pool and gym",
        "2026-12-02",
    )


# Notices with tables, for measuring table extraction. Each is drawn from a JSON
# file in backend/tests/tables/notices/. Between them they cover tables without
# borders or with only some lines, merged cells, cells of several lines, two
# tables on a page, tables that continue on the next page with and without
# their heading repeated, and notices with no table at all.
#
# A notice file has the notice's title, office, ref, dated, heading and
# signature, and a list of blocks, each one of:
#   {"para": text}, {"numbered": [text, ...]}, {"box": text} (a paragraph in a
#   box, which is not a table), or {"table": {...}}.
# A table has a label (its id in labels.json), widths in mm and rows. A cell is
# text ("\n" breaks the line) or {"text", "rowspan", "colspan"} for a merged
# cell, which is left out of the rows below or beside it that it covers.
# Optional: headingRows (default 1), borders (an fpdf2 TableBordersLayout,
# default ALL), features (tags for the results table), size, align,
# headingStyle ("shaded"), and breakAfterRow with repeatHeading for a table
# that ends the page after that many body rows and continues on the next.

SHADED = FontFace(emphasis="BOLD", fill_color=(220, 220, 220))


def table_notice(path):
    spec = json.loads(path.read_text(encoding="utf-8"))
    pdf = Notice(spec["office"])
    pdf.add_page()
    pdf.ref_line(spec["ref"], spec["dated"])
    pdf.heading(spec["heading"])
    for block in spec["blocks"]:
        ((kind, value),) = block.items()
        if kind == "para":
            pdf.para(value)
        elif kind == "numbered":
            pdf.numbered(value)
        elif kind == "box":
            pdf.box(value)
        elif kind == "table":
            draw_table(pdf, value)
        else:
            raise ValueError(f"{path.name}: unknown block {kind!r}")
    pdf.signature(spec["signature"]["name"], spec["signature"]["post"])
    return save(pdf, f"{path.stem}.pdf", spec["title"], None, folder=TABLE_PDFS)


def draw_table(pdf, spec):
    rows = [[c if isinstance(c, str) else Span(**c) for c in row] for row in spec["rows"]]
    heading_rows = spec.get("headingRows", 1)
    features = spec.get("features", ())
    options = {}
    if "size" in spec:
        options["size"] = spec["size"]
    if "align" in spec:
        options["align"] = tuple(spec["align"])
    if spec.get("headingStyle") == "shaded":
        options["heading_style"] = SHADED
    if "breakAfterRow" in spec:
        pdf.continued_grid(
            spec["label"],
            rows[:heading_rows],
            rows[heading_rows:],
            spec["widths"],
            spec["breakAfterRow"],
            spec["repeatHeading"],
            features,
            **options,
        )
    else:
        pdf.grid(
            rows,
            spec["widths"],
            label=spec["label"],
            borders=spec.get("borders", "ALL"),
            features=features,
            heading_rows=heading_rows,
            **options,
        )


def write_labels():
    tables = sum(len(doc["tables"]) for doc in LABELS)
    labels = {
        "about": (
            "What every table in the sample notices really contains, written by "
            "scripts/make_samples.py. `file` is relative to the repo. `rows` is the whole "
            "table, heading rows first; a merged cell's text is repeated in every row and "
            "column it covers, and `spans` says which cells were merged (row and col of "
            "the top left one, counted from 0). `pageRows` says which rows are drawn on "
            "which page. A notice with no tables has an empty list."
        ),
        "tableCount": tables,
        "documents": LABELS,
    }
    write_json(TABLES / "labels.json", labels)
    return tables


def write_json(path, data):
    """Indented JSON, with each table row and other short list on one line."""
    inline = {}

    def mark(value):
        key = f"@@{len(inline)}@@"
        inline[key] = json.dumps(value, ensure_ascii=False)
        return key

    for doc in data["documents"]:
        for table in doc["tables"]:
            for key in ("pages", "features"):
                table[key] = mark(table[key])
            for key in ("rows", "spans", "pageRows"):
                table[key] = [mark(item) for item in table[key]]
    text = json.dumps(data, indent=2, ensure_ascii=False)
    for key, value in inline.items():
        text = text.replace(f'"{key}"', value)
    path.write_text(text + "\n", encoding="utf-8", newline="\n")


def main():
    OUT.mkdir(exist_ok=True)
    TABLE_PDFS.mkdir(parents=True, exist_ok=True)
    notices = [
        exam_schedule(),
        hostel_fee(),
        placement_registration(),
        library_rules(),
        scanned_timings(),
    ]
    for i, notice in enumerate(notices, start=1):
        notice["id"] = i
    (OUT / "index.json").write_text(json.dumps(notices, indent=2) + "\n", newline="\n")
    for notice in notices:
        print(f"{notice['file']}: {notice['pageCount']} page(s)")

    files = sorted(TABLE_NOTICES.glob("*.json"))
    for path in files:
        table_notice(path)
    LABELS.extend(json.loads(WORD_LABELS.read_text(encoding="utf-8"))["documents"])
    tables = write_labels()
    print(f"{TABLE_PDFS.relative_to(ROOT).as_posix()}: {len(files)} notices")
    print(f"{tables} labelled tables in all")


if __name__ == "__main__":
    main()
