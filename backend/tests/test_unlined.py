"""Tables set out with spaces or a few lines. Nothing here has lines round
every cell; test_tables.py has the tables that do."""

import pytest

from pdf_toolkit.tables import MAYBE_CONTINUED, extract_tables
from pdf_toolkit.unlined import EMPTY_CELL, NO_NUMBERS

from .test_tables import BOTTOM, TOP, line, pdf, text

HEADING = ["Date", "Venue", "Time"]
ROWS = [
    ["12 Dec 2026", "Main gate", "09:00"],
    ["13 Dec 2026", "Library", "10:30"],
    ["14 Dec 2026", "Hall 2", "16:00"],
]
MORE = [["15 Dec 2026", "Main gate", "09:00"], ["16 Dec 2026", "Library", "11:00"]]
XS = [60, 180, 330]


def rows(cells, top=TOP, xs=None, bold_rows=1, pitch=16):
    """Text in columns. A cell can hold several lines, all starting at the top."""
    out, y = "", top
    for r, row in enumerate(cells):
        for x, cell in zip(xs or XS, row, strict=False):
            for i, part in enumerate(cell.split("\n")):
                out += text(x, y + 12 * i, part, bold=r < bold_rows) if part else ""
        y += pitch + 12 * max(cell.count("\n") for cell in row)
    return out


def at_bottom(cells, **kwargs):
    return rows(cells, top=BOTTOM + 80 - 16 * len(cells), **kwargs)


def read(*pages):
    return extract_tables(pdf(*pages))


def read_one(*pages):
    found = read(*pages)
    assert len(found) == 1
    return found[0]


def test_bold_heading_and_no_lines():
    found = read_one(rows([HEADING, *ROWS]))
    assert found.certain
    assert found.heading_rows == 1
    assert found.grid == [HEADING, *ROWS]
    assert found.row_pages == [1, 1, 1, 1]


def test_plain_heading_needs_a_line_under_it():
    plain = rows([HEADING, *ROWS], bold_rows=0)
    assert read(plain) == []
    found = read_one(plain + line(60, TOP + 13, 370, TOP + 13))
    assert found.certain
    assert found.grid == [HEADING, *ROWS]


def test_two_headings_side_by_side_are_not_joined_to_a_table_with_lines_beside_it():
    from .test_tables import table

    beside = table([["Room", "Seats"], ["L-1", "40"], ["L-2", "60"]], x=330, widths=[80, 80])
    found = read(
        rows([["Date", "Time"], ["12 Dec 2026", "09:00"], ["13 Dec 2026", "10:00"]]) + beside
    )
    assert [t.grid[0] for t in found] == [["Room", "Seats"]]


# Rows


def test_cell_on_several_lines():
    body = [
        ["12 Dec 2026", "Main gate, next to\nthe post office", "09:00"],
        ["13 Dec 2026", "Library", "10:30"],
        ["14 Dec 2026", "Hall 2 and the\nroom behind it", "16:00"],
    ]
    found = read_one(rows([HEADING, *body], pitch=20))
    assert found.certain
    assert found.grid[1][1] == "Main gate, next to the post office"
    assert found.grid[3][1] == "Hall 2 and the room behind it"


def test_rows_that_can_be_split_in_two_ways_are_uncertain():
    # Lines are as far apart in a cell as between rows, so "Carry a pen" could
    # be a row of its own.
    body = [["12 Dec 2026", "Main gate\nCarry a pen"], ["13 Dec 2026", "Library"]]
    found = read_one(rows([["Date", "Venue"], *body], pitch=12))
    assert not found.certain


def test_cell_beside_several_rows_is_uncertain():
    """A date written once, level with the middle of its two rows."""
    out = rows([["Date", "Notes"]], xs=[60, 180])
    out += text(60, TOP + 114, "15 Dec 2026") + text(180, TOP + 114, "Results")
    for i, day in enumerate(["12 Dec 2026", "13 Dec 2026", "14 Dec 2026"]):
        out += text(60, TOP + 26 + 32 * i, day)
        out += text(180, TOP + 18 + 32 * i, "Medical check") + text(
            180, TOP + 34 + 32 * i, "Interview"
        )
    assert not read_one(out).certain


@pytest.mark.parametrize("column", [0, 1, 2])
def test_empty_cell_is_kept_empty_but_uncertain(column):
    body = [list(row) for row in ROWS]
    body[1][column] = ""
    found = read_one(rows([HEADING, *body]))
    assert found.grid == [HEADING, *body]
    assert found.reasons[0] == EMPTY_CELL


def test_lines_between_rows_show_that_a_cell_is_empty():
    body = [ROWS[0], ["13 Dec 2026", "", "10:30"], ROWS[2]]
    drawn = "".join(line(60, TOP + 13 + 16 * i, 370, TOP + 13 + 16 * i) for i in range(4))
    found = read_one(rows([HEADING, *body]) + drawn)
    assert found.certain
    assert found.grid == [HEADING, *body]
    # The same, but the line above the empty cell is missing there.
    drawn = "".join(line(60, TOP + 13 + 16 * i, 370, TOP + 13 + 16 * i) for i in (0, 2, 3)) + line(
        60, TOP + 29, 150, TOP + 29
    )
    assert not read_one(rows([HEADING, *body]) + drawn).certain


def test_row_that_does_not_fit_the_columns_is_uncertain():
    out = rows([HEADING, *ROWS]) + text(60, TOP + 64, "15 Dec 2026 at the main gate or library")
    assert not read_one(out).certain


def test_paragraph_after_the_table_is_left_alone():
    out = rows([HEADING, *ROWS]) + text(60, TOP + 90, "Carry your identity card to the venue.")
    found = read_one(out)
    assert found.certain
    assert found.grid == [HEADING, *ROWS]


# Headings


def test_heading_over_two_columns():
    xs = [60, 200, 280, 380]
    out = text(60, TOP, "Course", bold=True) + text(225, TOP, "Seats", bold=True)
    out += text(380, TOP, "Fee", bold=True)
    out += text(200, TOP + 14, "Boys", bold=True) + text(280, TOP + 14, "Girls", bold=True)
    body = [["B.Tech.", "40", "42", "1,000"], ["B.Arch.", "20", "18", "1,500"]]
    found = read_one(out + rows(body, top=TOP + 30, xs=xs, bold_rows=0))
    assert found.grid[:2] == [
        ["Course", "Seats", "Seats", "Fee"],
        ["Course", "Boys", "Girls", "Fee"],
    ]
    assert found.heading_rows == 2
    assert {"row": 0, "col": 1, "rowspan": 1, "colspan": 2} in found.spans
    assert found.certain


def test_heading_that_names_only_one_of_two_columns_is_uncertain():
    out = rows([["Date", "Timings"], ["", "From", "To"]], xs=XS, bold_rows=2)
    body = [["12 Dec 2026", "09:00", "11:00"], ["13 Dec 2026", "10:00", "12:00"]]
    found = read_one(out + rows(body, top=TOP + 32, bold_rows=0))
    assert not found.certain


def test_bold_line_right_above_the_heading_is_uncertain():
    found = read_one(text(180, TOP - 13, "Name of the", bold=True) + rows([HEADING, *ROWS]))
    assert not found.certain


# Not a table


@pytest.mark.parametrize(
    "cells",
    [
        [["Do", "Don't"], ["Bring a pen", "Bring notes"], ["Reach by 08:45", "Leave early"]],
        [["Chief Warden", "Dean"], ["IIT Roorkee", "IIT Roorkee"], ["4 Jan 2027", "4 Jan 2027"]],
        [
            ["Library", "Hospital"],
            ["Room 12", "Room 14"],
            ["Phone 1", "Phone 2"],
            ["Gate 3", "Gate 1"],
        ],
        [
            ["Group A", "Group B"],
            ["1. Asha", "1. Kabir"],
            ["2. Omar", "2. Tara"],
            ["3. Ravi", "3. Sam"],
        ],
        [["Theme", "Book"], ["Rivers", "Water"], ["Cities", "Streets"], ["Work", "The Mill"]],
        [["Date", "Time"], ["12 Dec 2026", "09:00"]],
    ],
    ids=["lists", "signatures", "addresses", "numbered-lists", "words-only", "one-row"],
)
def test_not_a_table(cells):
    assert read(rows(cells, xs=[60, 300])) == []


def test_two_columns_of_text():
    column = [
        "Students are asked to keep their",
        "cards with them on all 7 days and",
        "to follow the staff.",
    ]
    cells = [["Hostels", "Messes"], *[[part, part] for part in column * 4]]
    assert read(rows(cells, xs=[60, 310], pitch=13)) == []


def test_uncertain_without_a_column_of_numbers():
    body = [["Bank", "10:00"], ["Library", "Always open"], ["Post office", "09:30"]]
    found = read_one(rows([["Counter", "Opens"], *body]))
    assert found.reasons == [NO_NUMBERS]
    assert found.grid[1:] == body


# The next page


@pytest.mark.parametrize("repeated", [True, False])
def test_continued_table(repeated):
    rest = rows([HEADING, *MORE]) if repeated else rows(MORE, bold_rows=0)
    found = read_one(at_bottom([HEADING, *ROWS]), rest)
    assert found.certain
    assert found.pages == [1, 2]
    assert found.grid == [HEADING, *ROWS, *MORE]
    assert found.row_pages == [1, 1, 1, 1, 2, 2]


def test_continued_past_a_header_and_page_number():
    def page(number, content):
        return text(60, 40, "IIT Roorkee") + content + text(500, 800, f"Page {number}")

    rest = page(2, rows(MORE, top=60, bold_rows=0))
    found = read_one(page(1, at_bottom([HEADING, *ROWS])), rest)
    assert found.certain
    assert found.grid == [HEADING, *ROWS, *MORE]


def test_next_page_with_other_numbers_is_not_joined():
    first, second = read(
        at_bottom([HEADING, *ROWS]), rows([["Library", "Main gate", "09:00"]] * 3, bold_rows=0)
    )
    assert first.grid == [HEADING, *ROWS]
    assert MAYBE_CONTINUED in second.reasons


def test_text_on_the_next_page_is_not_part_of_the_table():
    prose = text(60, 60, "Students who miss their turn should write to the office by Friday.")
    found = read_one(at_bottom([HEADING, *ROWS]), prose)
    assert found.pages == [1]
    assert found.certain


def test_other_heading_on_the_next_page_is_another_table():
    other = rows([["Day", "Office", "Opens at"], *MORE])
    assert [t.pages for t in read(at_bottom([HEADING, *ROWS]), other)] == [[1], [2]]
