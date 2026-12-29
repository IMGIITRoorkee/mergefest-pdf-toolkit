"""Measure table extraction on the labelled notices in tests/tables/.

`pytest tests/test_table_accuracy.py -s` prints the numbers.
"""

import json
from pathlib import Path

import pytest

from pdf_toolkit.tables import extract_tables

ROOT = Path(__file__).resolve().parents[2]
LABELS = ROOT / "backend" / "tests" / "tables" / "labels.json"

# What we get now in each group of notices: heading cells, body cells and whole
# tables that are right, and things that aren't a table but are read as an
# uncertain one. Raise the first three when extraction improves, and never lower
# them; the last may only go down. The notices with "tune": false are kept aside:
# don't look at them while changing the rules.
FIRST = "The first notices"
TUNED = "Without full lines, used for the rules"
ASIDE = "Without full lines, kept aside"
NOW = {FIRST: (101, 1085, 29, 0), TUNED: (39, 308, 10, 0), ASIDE: (28, 257, 8, 1)}


def scored_cells(label):
    """Every position, but only the top left one of a merged cell."""
    covered = {
        (s["row"] + r, s["col"] + c)
        for s in label["spans"]
        for r in range(s["rowspan"])
        for c in range(s["colspan"])
        if r or c
    }
    rows = label["rows"]
    return [(r, c) for r in range(len(rows)) for c in range(len(rows[0])) if (r, c) not in covered]


def cells_right(label, table):
    def at(r, c):
        return table.grid[r][c] if r < len(table.grid) and c < len(table.grid[r]) else None

    return [(r, c) for r, c in scored_cells(label) if at(r, c) == label["rows"][r][c]]


def exactly_right(label, table):
    """Every cell, merged cell and page is right. So is the heading, unless
    the table is marked uncertain, when its heading isn't used."""
    row_pages = [p["page"] for p in label["pageRows"] for _ in range(p["from"], p["to"])]
    return (table.grid, table.spans, table.row_pages) == (
        label["rows"],
        label["spans"],
        row_pages,
    ) and (table.heading_rows == label["headingRows"] or not table.certain)


@pytest.fixture(scope="module")
def results():
    """For each group, (label, the table found for it or None), and the tables
    with no label."""
    groups = {name: ([], []) for name in NOW}
    for document in json.loads(LABELS.read_text(encoding="utf-8"))["documents"]:
        pairs, false = groups[{None: FIRST, True: TUNED, False: ASIDE}[document.get("tune")]]
        with (ROOT / document["file"]).open("rb") as f:
            found = extract_tables(f)
        for label in document["tables"]:
            near = [t for t in found if t.pages[0] == label["pages"][0] and cells_right(label, t)]
            best = max(near, key=lambda t: len(cells_right(label, t)), default=None)
            if best:
                found.remove(best)
            pairs.append((label, best))
        false += [(document["file"], table) for table in found]
    return groups


def summary(pairs):
    right = {"heading": 0, "body": 0}
    total = {"heading": 0, "body": 0}
    for label, table in pairs:
        ok = set(cells_right(label, table)) if table else set()
        for cell in scored_cells(label):
            kind = "heading" if cell[0] < label["headingRows"] else "body"
            total[kind] += 1
            right[kind] += cell in ok
    exact = [(label, t) for label, t in pairs if t and exactly_right(label, t)]
    return right, total, exact


def test_enough_notices_are_kept_aside():
    documents = json.loads(LABELS.read_text(encoding="utf-8"))["documents"]
    added = [d for d in documents if "tune" in d]
    for has_table in (True, False):
        some = [d for d in added if bool(d["tables"]) == has_table]
        assert len(some) >= 10
        assert sum(not d["tune"] for d in some) >= 5


def test_accuracy_does_not_drop(results):
    pairs = [pair for found, _ in results.values() for pair in found]
    false = [table for _, tables in results.values() for table in tables]
    groups = {
        "All tables": (pairs, false),
        "Drawn with lines": ([p for p in pairs if p[0]["borders"] == "all"], None),
        "Exported from Word": ([p for p in pairs if p[0]["id"].startswith("word-")], None),
        "Plain heading": ([p for p in pairs if "plain-heading" in p[0]["features"]], None),
        **results,
    }
    columns = ["Tables", "Heading cells right", "Body cells right", "Exactly right", "Left out"]
    columns += ["Right but marked uncertain", "False tables", "Wrong but certain"]
    print("\n| " + " | ".join(columns) + " |\n|" + " --- |" * len(columns))
    for name, (group, not_tables) in groups.items():
        right, total, exact = summary(group)
        left_out = sum(table is None for _, table in group)
        unsure = sum(not table.certain for _, table in exact)
        wrong = len(certain_but_wrong(group, not_tables or []))
        print(
            f"| {name} | {right['heading']}/{total['heading']} | {right['body']}/{total['body']} "
            f"| {len(exact)}/{len(group)} | {left_out} | {unsure} "
            f"| {'' if not_tables is None else len(not_tables)} | {wrong} |"
        )

    for name, (group, not_tables) in results.items():
        heading, body, tables, false_tables = NOW[name]
        right, _, exact = summary(group)
        assert right["heading"] >= heading, name
        assert right["body"] >= body, name
        assert len(exact) >= tables, name
        assert len(not_tables) <= false_tables, name


def certain_but_wrong(pairs, not_tables):
    wrong = [label["id"] for label, t in pairs if t and t.certain and not exactly_right(label, t)]
    return wrong + [file for file, table in not_tables if table.certain]


@pytest.mark.parametrize("name", NOW)
def test_nothing_wrong_is_certain(results, name):
    assert certain_but_wrong(*results[name]) == []


def test_correct_tables_are_not_marked_uncertain_needlessly(results):
    unsure = {
        label["id"] for pairs, _ in results.values() for label, t in pairs if t and not t.certain
    }
    assert unsure == {
        # Nothing but the words themselves says which row is this one's heading.
        "word-quiz-contacts",
        # Without lines, a column of numbers has to show where the rows are.
        "library-hours",
        "scholarships",
        # Without lines, an empty cell may be part of a merged one. In the
        # second table it is.
        "open-lab",
        "blood-donation",
    }


def test_tables_with_lines_do_not_depend_on_the_others(monkeypatch):
    """What is read from a table drawn with lines stays the same, whatever is
    read from the rest of its page."""

    def read(document):
        with (ROOT / document["file"]).open("rb") as f:
            return extract_tables(f)

    documents = [
        d
        for d in json.loads(LABELS.read_text(encoding="utf-8"))["documents"]
        if d["tables"] and all(t["borders"] == "all" for t in d["tables"])
    ]
    assert len(documents) >= 20
    together = [read(d) for d in documents]
    monkeypatch.setattr("pdf_toolkit.unlined.read_unlined", lambda *args: [])
    assert together == [read(d) for d in documents]
