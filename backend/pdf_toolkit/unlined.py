"""Read tables that are set out with spaces, or with only a few lines.

Without lines round every cell, two columns of text, addresses side by side or
a list can all look like a table. So a table has to start with a heading row
that is bold or has a line under it, and the numbers in it have to run down a
column. Anything else is left out. What is found is marked certain only if the
words can be read as rows and columns in just one way.
"""

import re
from collections import Counter
from dataclasses import dataclass

from .tables import (
    DATE,
    IRREGULAR,
    MERGED_ROWS,
    NO_HEADING,
    TIME,
    UNREADABLE,
    Piece,
    _has_digit,
    _is_bold,
    _looks_like,
    _only_repeated,
    _positions,
    _shape,
    find_heading,
)

# In points, or as a part of the size of the text.
BASELINE_TOLERANCE = 2  # how far apart words on one line may sit
ALIGNED = 1.5  # how far apart the tops, or the middles, of two cells in a row may be
COLUMN_GAP = 0.45  # x size: a space is about 0.28, or 0.4 in justified text
ROW_GAP = 2.6  # x size: rows further apart than this are not one table
MAX_HEADING_LINES = 3

LIST_NUMBER = r"\(?(\d{1,2}|[a-zA-Z]|[ivx]+)[.)]\s+"  # "1. ", "(a) "

SEVERAL_WAYS = "The rows can be split in more than one way."
NOT_IN_COLUMNS = "Text right next to the table does not fit its columns."
EMPTY_CELL = "An empty cell may be part of a merged one."
NO_NUMBERS = "No column has the same kind of number in every row."


@dataclass
class Text:
    """Words with only ordinary spaces between them, on one line."""

    words: list

    def __post_init__(self):
        self.x0 = self.words[0]["x0"]
        self.x1 = self.words[-1]["x1"]
        self.top = min(w["top"] for w in self.words)
        self.bottom = max(w["bottom"] for w in self.words)
        self.text = " ".join(w["text"] for w in self.words)
        self.bold = all(_is_bold(w) for w in self.words)


@dataclass
class Line:
    parts: list

    def __post_init__(self):
        self.top = min(p.top for p in self.parts)
        self.bottom = max(p.bottom for p in self.parts)
        self.size = self.bottom - self.top
        self.bold = all(p.bold for p in self.parts)


@dataclass
class Found:
    """A table in the making: its columns as [left, right], its heading as
    {column: text} for each line, and its lines."""

    columns: list
    heading: list
    merged: list  # (first column, last column, text) of headings over several
    body: list
    reasons: list


def read_unlined(page, words, lined, previous):
    """The tables on a page that `lined`, the areas of the tables already read
    by their lines, don't cover. `previous` is the last table on the page
    before, which may go on here without its heading."""
    lines = _split_lines(words)
    # A line at the same height as a table with lines may be a column of it.
    free = [
        line
        for line in lines
        if not any(line.bottom > top and line.top < bottom for _, top, _, bottom in lined)
    ]
    rules = [e for e in page.edges if e["orientation"] == "h"]
    pieces = []
    if previous is not None and previous.strips:
        piece = _read_rest(page.page_number, free, rules, previous)
        if piece:
            pieces.append(piece)
            free = [line for line in free if line.top >= piece.bbox[3]]

    start = 0
    while start < len(free):
        depth, reasons = _heading_at(free, start, rules)
        found = depth and _gather(free, start, depth, rules)
        if not found:
            start += 1
            continue
        found.reasons += reasons
        piece = _to_piece(page.page_number, free[start : start + depth], found, rules)
        if piece:
            pieces.append(piece)
        start += depth + len(found.body)
    return pieces


# Lines and columns


def _split_lines(words):
    """The words as lines, each split where a gap is too wide for a space."""
    rows = []
    for word in sorted(words, key=lambda w: (w["bottom"], w["x0"])):
        if rows and word["bottom"] - rows[-1][0]["bottom"] <= BASELINE_TOLERANCE:
            rows[-1].append(word)
        else:
            rows.append([word])
    lines = []
    for row in rows:
        row.sort(key=lambda w: w["x0"])
        gap = _column_gap(row)
        parts = [[row[0]]]
        for word in row[1:]:
            if word["x0"] - parts[-1][-1]["x1"] >= gap:
                parts.append([word])
            else:
                parts[-1].append(word)
        lines.append(Line([Text(part) for part in parts]))
    return lines


def _column_gap(row):
    size = max(w["bottom"] - w["top"] for w in row)
    widths = [c["x1"] - c["x0"] for w in row for c in w["chars"]]
    # In a typewriter font a space is as wide as a letter.
    typewriter = len(widths) > 5 and max(widths) - min(widths) < 0.1
    return 1.5 * widths[0] if typewriter else COLUMN_GAP * size


def _home(part, columns, gap):
    """The one column a piece of text is in, or None."""
    near = [k for k, (x0, x1) in enumerate(columns) if part.x0 < x1 + gap and part.x1 > x0 - gap]
    return near[0] if len(near) == 1 else None


def _fit(line, columns, gap):
    """The columns, widened to hold the line, or None if it isn't in them."""
    wider = [list(c) for c in columns]
    for n, part in enumerate(line.parts):
        k = _home(part, wider, gap)
        if k is None and len(line.parts) == len(columns):
            k = n  # beside its heading, not under it, but there is only one place for it
        if k is None:
            return None
        wider[k] = [min(wider[k][0], part.x0), max(wider[k][1], part.x1)]
    if any(b[0] - a[1] < gap for a, b in zip(wider, wider[1:], strict=False)):
        return None
    return wider


def _gap_for(line):
    return min(_column_gap(p.words) for p in line.parts)


# Finding a table


def _is_ruled(line, rules):
    """Whether a line is drawn under all of the text."""
    left, right = line.parts[0].x0 + 3, line.parts[-1].x1 - 3
    under = [e for e in rules if -1 <= e["top"] - line.bottom < line.size / 2]
    # Some programs draw it one cell at a time.
    reach = left
    for edge in sorted(under, key=lambda e: e["x0"]):
        if edge["x0"] <= reach + 1:
            reach = max(reach, edge["x1"])
    return bool(under) and reach >= right


def _heading_at(lines, start, rules):
    """How many lines from `start` are a heading row, or 0, and any doubts."""
    first = lines[start]
    if len(first.parts) < 2:
        return 0, []
    depth = 1
    if first.bold:
        while (
            depth <= MAX_HEADING_LINES
            and start + depth < len(lines)
            and lines[start + depth].bold
            and not _is_ruled(lines[start + depth - 1], rules)
            and _close(lines[start + depth - 1], lines[start + depth])
        ):
            depth += 1
        if depth > MAX_HEADING_LINES:
            return 1, [NO_HEADING]
    elif not _is_ruled(first, rules):
        return 0, []
    before = lines[start - 1] if start else None
    # The top line of a tall heading, or of one that isn't bold.
    if before and _close(before, first) and (before.bold or not first.bold):
        return depth, [NO_HEADING]
    return depth, []


def _close(above, below):
    return below.bottom - above.bottom <= 1.6 * below.size


def _gather(lines, start, depth, rules):
    """The table under a heading, or None."""
    heading, below = lines[start : start + depth], lines[start + depth :]
    best = None
    # Text between two lower headings is over a column of its own, or over both.
    for between_is_column in (True, False):
        found = _heading_columns(heading, between_is_column)
        if not found:
            continue
        _add_body(found, heading[-1], below, rules)
        used = {_home(p, found.columns, 0.1) for line in found.body for p in line.parts}
        if len(found.body) >= 2 and len(used) == len(found.columns):
            best = found
            break
    return best


def _heading_columns(heading, between_is_column):
    """The columns named in the last line of a heading, and any that only the
    lines above it name."""
    gap = max(_gap_for(line) for line in heading)
    columns = [[p.x0, p.x1] for p in heading[-1].parts]
    placed = [
        (len(heading) - 1, column, p.text)
        for column, p in zip(columns, heading[-1].parts, strict=True)
    ]
    columns = list(columns)
    merged = []
    for number, line in enumerate(heading[:-1]):
        for part in line.parts:
            near = [c for c in columns if part.x0 < c[1] + gap and part.x1 > c[0] - gap]
            left = [c for c in columns if c[1] <= part.x0]
            right = [c for c in columns if c[0] >= part.x1]
            if len(near) == 1 and not _is_level(part, near[0]):
                # It sticks out on one side, over the column there.
                k = next(k for k, c in enumerate(columns) if c is near[0])
                k += -1 if part.x0 < near[0][0] else 1
                near = sorted([near[0], columns[k]]) if 0 <= k < len(columns) else near
            if len(near) == 1:
                near[0][:] = min(near[0][0], part.x0), max(near[0][1], part.x1)
                placed.append((number, near[0], part.text))
            elif near:
                merged.append((near[0], near[-1], part.text))
            elif left and right and not between_is_column:
                merged.append((left[-1], right[0], part.text))
            else:
                columns.append([part.x0, part.x1])
                placed.append((number, columns[-1], part.text))
                columns.sort()
    if len(columns) < 2:
        return None

    def index(column):
        return next(k for k, c in enumerate(columns) if c is column)

    texts = [{index(c): text for n, c, text in placed if n == k} for k in range(len(heading))]
    spans = [(index(a), index(b), text) for a, b, text in merged]
    return Found([list(c) for c in columns], texts, spans, [], [])


def _is_level(part, column):
    """Whether a text starts, ends or has its middle where the column does."""
    left, right = part.x0 - column[0], part.x1 - column[1]
    return min(abs(left), abs(right), abs(left + right) / 2) <= ALIGNED


def _add_body(found, heading, below, rules):
    """Add the lines under the heading that are in its columns."""
    gap = _gap_for(heading)
    before, gaps = heading, []
    for line in below:
        step = line.bottom - before.bottom
        wider = _fit(line, found.columns, gap)
        usual = 1.2 * max(gaps) + 1 if gaps else ROW_GAP * heading.size
        far = step > usual
        if step > max(ROW_GAP * heading.size, usual):
            # A row after a wide gap means there is more table than was read.
            if wider and gaps and len(line.parts) == len(found.columns):
                found.reasons.append(NOT_IN_COLUMNS)
            return
        if not wider:
            if not far:
                found.reasons.append(NOT_IN_COLUMNS)
            return
        if far and len(line.parts) < 2:
            return
        if heading.bold and line.bold and len(line.parts) == len(found.columns):
            if not any(_has_digit(p.text) for p in line.parts):  # another heading
                found.reasons.append(IRREGULAR)
                return
        found.columns = wider
        found.body.append(line)
        gaps.append(step)
        before = line


# Rows


def _cells(found):
    """The text in each column, from the top."""
    columns = [[] for _ in found.columns]
    for line in found.body:
        for part in line.parts:
            columns[_home(part, found.columns, 0.1)].append(part)
    return columns


def _split_rows(found, rules):
    """The rows as a list of texts for each column, and any doubts."""
    columns = _cells(found)
    width = found.columns[-1][1] - found.columns[0][0]
    everything = [t for column in columns for t in column]
    top, bottom = min(t.bottom for t in everything), max(t.top for t in everything)
    drawn = [
        y
        for y in _positions(e["top"] for e in rules if top - 1 <= e["top"] <= bottom + 1)
        if sum(e["x1"] - e["x0"] for e in rules if abs(e["top"] - y) <= 1) >= 0.9 * width
    ]
    if drawn:
        rows = _between_lines(columns, drawn)
        if all(min(len(cell) for cell in row if cell) == 1 for row in rows if any(row)):
            inside = _is_line_inside(rows, rules, found.columns)
            reasons = [MERGED_ROWS] if inside or any(_may_be_two(row) for row in rows) else []
            if not _all_empty_cells_closed(rows, drawn, rules, found.columns):
                reasons.append(EMPTY_CELL)
            return rows, reasons

    ways = {}
    for column in columns:
        for align in (_by_top, _by_middle):
            rows = align(columns, column)
            if rows and _in_order(rows) and all(_keeps(rows, y) for y in drawn):
                ways.setdefault(repr(_grid(rows)), rows)
    ways = list(ways.values())
    if not ways:
        return _by_line(columns), [IRREGULAR]
    reasons = []
    if len(ways) > 1:
        # The space between rows can settle it.
        settled = [rows for rows in ways if _evenly_spaced(rows)]
        if len(settled) == 1:
            ways = settled
        else:
            reasons.append(SEVERAL_WAYS)
    rows = max(ways, key=lambda rows: (sum(bool(row[0]) for row in rows) / len(rows), len(rows)))
    inside = _is_line_inside(rows, rules, found.columns)
    if (
        inside
        or any(_may_be_two(row) for row in rows)
        or not (_evenly_spaced(rows) or _reads_on(rows))
    ):
        reasons.append(MERGED_ROWS)
    if not all(cell for row in rows for cell in row):
        reasons.append(EMPTY_CELL)
    return rows, reasons


def _all_empty_cells_closed(rows, drawn, rules, columns):
    """Whether a line is drawn above every empty cell, so that it isn't the
    rest of a merged one. Nothing says so for a row with one text: it may be a
    note, or a title over the rows below."""
    for row in rows:
        if sum(map(bool, row)) == 1:
            return False
        above = max((y for y in drawn if y <= _extent(row)[0] + 1), default=None)
        for cell, (x0, x1) in zip(row, columns, strict=True):
            closed = above is not None and any(
                abs(e["top"] - above) <= 1 and e["x0"] <= x0 + 3 and e["x1"] >= x1 - 3
                for e in rules
            )
            if not cell and not closed and row is not rows[0]:
                return False
    return True


def _between_lines(columns, drawn):
    rows = [[[] for _ in columns] for _ in range(len(drawn) + 1)]
    for c, column in enumerate(columns):
        for text in column:
            rows[sum(y < (text.top + text.bottom) / 2 for y in drawn)][c].append(text)
    return [row for row in rows if any(row)]


def _by_top(columns, starts):
    """Rows that each start level with a text in `starts`."""
    rows = [[[] for _ in columns] for _ in starts]
    for c, column in enumerate(columns):
        for text in column:
            k = max(
                (i for i, s in enumerate(starts) if s.bottom <= text.bottom + ALIGNED), default=None
            )
            if k is None:
                return None
            if not rows[k][c] and abs(starts[k].bottom - text.bottom) > ALIGNED:
                return None
            rows[k][c].append(text)
    return rows


def _by_middle(columns, middles):
    """Rows whose cells all have their middle level with a text in `middles`."""
    rows = [[[] for _ in columns] for _ in middles]
    for c, column in enumerate(columns):
        rest = list(column)
        for k, middle in enumerate(middles):
            for count in range(1, len(rest) + 1):
                away = (rest[0].top + rest[count - 1].bottom - middle.top - middle.bottom) / 2
                if abs(away) <= ALIGNED:
                    rows[k][c], rest = rest[:count], rest[count:]
                    break
        if rest:
            return None
    return rows


def _by_line(columns):
    rows = {}
    for c, column in enumerate(columns):
        for text in column:
            key = next((b for b in rows if abs(b - text.bottom) <= BASELINE_TOLERANCE), text.bottom)
            rows.setdefault(key, [[] for _ in columns])[c].append(text)
    return [rows[b] for b in sorted(rows)]


def _extent(row):
    texts = [t for cell in row for t in cell]
    return min(t.top for t in texts), max(t.bottom for t in texts)


def _in_order(rows):
    """No row starts before the one above it ends. Tall letters may touch."""
    extents = [_extent(row) for row in rows]
    return all(a[1] <= b[0] + 3 for a, b in zip(extents, extents[1:], strict=False))


def _keeps(rows, y):
    """Whether a drawn line is between two rows and not through one."""
    return not any(top < y - 1 and bottom > y + 1 for top, bottom in map(_extent, rows))


def _evenly_spaced(rows):
    """Whether lines in a cell are closer together than rows are, or if every
    line is a row, whether all are the same distance apart."""
    extents = [_extent(row) for row in rows]
    between = [b[0] - a[1] for a, b in zip(extents, extents[1:], strict=False)]
    within = [
        b.top - a.bottom
        for row in rows
        for cell in row
        for a, b in zip(cell, cell[1:], strict=False)
    ]
    if not between:
        return False
    if within:
        return max(within) + 1 < min(between)
    return max(between) - min(between) <= ALIGNED


def _is_line_inside(rows, rules, columns):
    """Whether a line is drawn through a row in some of its columns, as beside
    a cell that is merged over several rows."""
    left, right = columns[0][0], columns[-1][1]
    return any(
        top + 4 < e["top"] < bottom - 4 and e["x0"] < right and e["x1"] > left
        for top, bottom in map(_extent, rows)
        for e in rules
    )


def _reads_on(rows):
    """Whether every second line in a cell goes on from the one above it. If
    not, one cell may stand beside several rows."""
    seconds = [(a, b) for row in rows for cell in row for a, b in zip(cell, cell[1:], strict=False)]
    return bool(seconds) and all(b.text[0].islower() for _, b in seconds)


def _may_be_two(row):
    """Whether a row reads as if it were two: several cells have a second line
    at the same height, or a cell has the same kind of number on each line."""
    seconds = Counter(round(cell[1].bottom / 2) for cell in row if len(cell) > 1)
    if any(count > 1 for count in seconds.values()):
        return True
    return any(
        _looks_like(a.text, b.text) for cell in row for a, b in zip(cell, cell[1:], strict=False)
    )


def _grid(rows):
    return [[" ".join(t.text for t in cell) for cell in row] for row in rows]


# Is it a table?


def _kind(text):
    """What a value looks like. A list's number says nothing about the rest."""
    text = re.sub(LIST_NUMBER, "", text)
    if not _has_digit(text):
        return None
    if re.search(DATE, text, re.I):
        return "date"
    if re.search(TIME, text, re.I):
        return "time"
    return re.sub(r"\d+", "9", text.replace(",", "")).lower()


def _loose_kind(text):
    """The same for "Room 1" and "Lab 2"."""
    kind = _kind(text)
    return kind and _shape(kind)


def _number_columns(rows, share, kind=_kind):
    """Columns with the same kind of number in at least this share of rows."""
    good = []
    for c in range(len(rows[0])):
        kinds = Counter(filter(None, (kind(row[c]) for row in rows)))
        filled = sum(bool(row[c]) for row in rows)
        if kinds and kinds.most_common(1)[0][1] >= max(2, share * filled):
            good.append(c)
    return good


def _proves_rows(names, body):
    """Whether a column has the same kind of number all the way down, and none
    in its heading. In only two rows, "Room 1" and "Room 2" could be chance."""
    return any(
        not _has_digit(names[c]) and (len(body) > 2 or not re.match("[a-z]+ 9", _kind(body[0][c])))
        for c in _number_columns(body, 1)
    )


def _is_lists(rows):
    """Numbered lists next to each other."""
    numbered = [
        all(re.match(LIST_NUMBER, row[c]) for row in rows if row[c]) for c in range(len(rows[0]))
    ]
    return sum(numbered) > 1


def _is_side_by_side(rows):
    """Addresses, or other blocks next to each other: "Phone 1" is beside
    "Phone 2", and what is under it is something else."""
    compared = alike = 0
    for row in rows:
        kinds = [kind for kind in map(_kind, row) if kind]
        if len(kinds) > 1:
            compared += 1
            alike += len(set(kinds)) == 1
    if not alike or alike < compared / 2:
        return False
    down = [[kind for row in rows if (kind := _kind(row[c]))] for c in range(len(rows[0]))]
    return not any(len(kinds) > 1 and len(set(kinds)) == 1 for kinds in down)


def _to_piece(number, heading_lines, found, rules):
    """The table as a grid, or None if it doesn't look like one after all."""
    rows, reasons = _split_rows(found, rules)
    body = _grid(rows)
    if (
        len(body) < 2
        or _is_lists(body)
        or not _number_columns(body, 0.5, _loose_kind)
        or _is_side_by_side(body)
    ):
        return None

    heading, spans, clear = _read_heading(found)
    proved = _proves_rows(heading[-1], body)
    if not proved and len(body) == 2:  # too little to go on
        return None
    grid = heading + body
    bold = [[True] * len(body[0]) for _ in heading]
    bold += [[bool(cell) and all(t.bold for t in cell) for cell in row] for row in rows]
    plain = [[None] * len(body[0]) for _ in grid]
    piece = Piece(number, [p.x0 for line in heading_lines for p in line.parts], grid, spans)
    piece.heading_rows = find_heading(grid, spans, bold, plain) if clear else 0
    piece.reasons = found.reasons + reasons
    if not proved:
        piece.reasons.append(NO_NUMBERS)
    texts = [t for line in heading_lines + found.body for t in line.parts]
    piece.reasons += _unreadable(texts)
    return _finish(piece, texts, found.columns)


def _unreadable(texts):
    for text in texts:
        for word in text.words:
            if "(cid:" in word["text"] or not word["text"].isprintable():
                return [UNREADABLE]
            if not all(c["upright"] for c in word["chars"]):
                return [UNREADABLE]
    return []


def _finish(piece, texts, columns):
    piece.reasons = list(dict.fromkeys(piece.reasons))
    piece.strips = columns
    piece.bbox = (
        columns[0][0],
        min(t.top for t in texts),
        columns[-1][1],
        max(t.bottom for t in texts),
    )
    return piece


def _read_heading(found):
    """The heading's rows, its merged cells, and whether it reads one way."""
    width = len(found.columns)
    lines = found.heading
    if not found.merged:
        # One name for each column, some of them on several lines.
        names = [" ".join(line[c] for line in lines if c in line) for c in range(width)]
        return [names], [], len(lines[0]) == width
    top = [lines[0].get(c, "") for c in range(width)]
    names = [lines[-1].get(c, "") for c in range(width)]
    spans, clear = [], len(lines) == 2
    covered = set()
    for first, last, text in found.merged:
        spans.append({"row": 0, "col": first, "rowspan": 1, "colspan": last - first + 1})
        clear &= covered.isdisjoint(range(first, last + 1))
        covered |= set(range(first, last + 1))
        for c in range(first, last + 1):
            clear &= not top[c] and bool(names[c])
            top[c] = text
    for c in set(range(width)) - covered:
        clear &= bool(top[c]) != bool(names[c])
        spans.append({"row": 0, "col": c, "rowspan": 2, "colspan": 1})
        top[c] = names[c] = " ".join(filter(None, (top[c], names[c])))
    return [top, names], sorted(spans, key=lambda s: s["col"]), clear


# The next page


def _read_rest(number, lines, rules, previous):
    """The rows at the top of a page that go on from the table before it."""
    if not previous.reaches_bottom or previous.page != number - 1:
        return None
    start = 0
    while start < len(lines) and _only_repeated(
        [(lines[start].top, " ".join(p.text for p in lines[start].parts))], previous.page_lines
    ):
        start += 1
    if start == len(lines) or _heading_at(lines, start, rules)[0]:
        return None
    first = lines[start]
    found = Found(previous.strips, [], [], [], [])
    wider = _fit(first, found.columns, _gap_for(first))
    if not wider:
        return None
    found.columns = wider
    found.body.append(first)
    _add_body(found, first, lines[start + 1 :], rules)
    rows, reasons = _split_rows(found, rules)
    body = _grid(rows)
    piece = Piece(number, previous.columns, body, [])
    piece.reasons = found.reasons + reasons
    if not _number_columns(body, 1):
        piece.reasons.append(NO_NUMBERS)
    texts = [t for line in found.body for t in line.parts]
    piece.reasons += _unreadable(texts)
    return _finish(piece, texts, found.columns)
