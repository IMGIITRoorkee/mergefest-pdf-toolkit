import calendar
import re
from dataclasses import dataclass
from datetime import date, datetime, time

MONTHS = {
    "january": 1,
    "jan": 1,
    "february": 2,
    "feb": 2,
    "march": 3,
    "mar": 3,
    "april": 4,
    "apr": 4,
    "may": 5,
    "june": 6,
    "jun": 6,
    "july": 7,
    "jul": 7,
    "august": 8,
    "aug": 8,
    "september": 9,
    "sep": 9,
    "sept": 9,
    "october": 10,
    "oct": 10,
    "november": 11,
    "nov": 11,
    "december": 12,
    "dec": 12,
}
MONTH_PATTERN = "(?:{})".format(
    "|".join(sorted((re.escape(name) for name in MONTHS), key=len, reverse=True))
)
ORDINAL = r"(?:st|nd|rd|th)"
MONTH_FIRST = (
    r"(?<!\w)("
    + MONTH_PATTERN
    + r")\s+(\d{1,2})(?!\d)"
    + ORDINAL
    + r"?(?:\s*,?\s*(\d{2,4}))?(?!\d|\w)"
)
DAY_FIRST = (
    r"(?<!\w)(\d{1,2})" + ORDINAL + r"?\s+(" + MONTH_PATTERN + r")(?:\s*,?\s*(\d{2,4}))?(?!\w)"
)
NUMERIC = r"(?<!\d)(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})(?!\d)"
DAY_FIRST_TOKEN = r"\d{1,2}" + ORDINAL + r"?\s+" + MONTH_PATTERN + r"(?:\s*,?\s*\d{2,4})?"
MONTH_FIRST_TOKEN = (
    r"(?<!\w)" + MONTH_PATTERN + r"\s+\d{1,2}(?!\d)" + ORDINAL + r"?(?:\s*,?\s*\d{2,4})?(?!\d|\w)"
)
NUMERIC_TOKEN = r"\d{1,2}[./-]\d{1,2}[./-]\d{2,4}"


@dataclass(frozen=True)
class ExtractedDate:
    start_date: date
    end_date: date | None
    start_time: time | None
    end_time: time | None
    has_time: bool
    label: str
    page_number: int
    source_text: str
    date_type: str


def _valid_date(year, month, day):
    try:
        return date(year, month, day)
    except ValueError:
        return None


def _resolve_year(year_text):
    if len(year_text) == 2:
        return 2000 + int(year_text)
    return int(year_text)


def find_notice_issue_date(pages, upload_date=None):
    for text in pages:
        field = re.search(
            r"\b(?:Dated|Date)\s*[:\-]\s*([^\n,;]+)",
            text,
            re.I,
        )
        if field:
            candidate = field.group(1).strip()
            for pattern in (
                re.compile(DAY_FIRST, re.I),
                re.compile(MONTH_FIRST, re.I),
                re.compile(NUMERIC),
            ):
                match = pattern.search(candidate)
                if match:
                    parsed = parse_explicit_or_missing(match.group(0), None)
                    if parsed:
                        return parsed
    if upload_date:
        return upload_date.date() if isinstance(upload_date, datetime) else upload_date
    return None


def parse_explicit_or_missing(text, issue_date):
    text = text.strip()
    numeric = re.fullmatch(r"(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})", text)
    if numeric:
        return _valid_date(
            _resolve_year(numeric.group(3)),
            int(numeric.group(2)),
            int(numeric.group(1)),
        )

    match = re.fullmatch(
        r"(\d{1,2})" + ORDINAL + r"?\s+(" + MONTH_PATTERN + r")(?:\s*,?\s*(\d{2,4}))?",
        text,
        re.I,
    )
    if match:
        day = int(match.group(1))
        month = MONTHS[match.group(2).lower()]
        year_text = match.group(3)
    else:
        match = re.fullmatch(
            r"(" + MONTH_PATTERN + r")\s+(\d{1,2})" + ORDINAL + r"?(?:\s*,?\s*(\d{2,4}))?",
            text,
            re.I,
        )
        if not match:
            return None
        month = MONTHS[match.group(1).lower()]
        day = int(match.group(2))
        year_text = match.group(3)

    if year_text:
        return _valid_date(_resolve_year(year_text), month, day)
    return infer_missing_year(day, month, issue_date)


def infer_missing_year(day, month, issue_date):
    if issue_date is None:
        return None
    same_year = _valid_date(issue_date.year, month, day)
    if same_year and same_year >= issue_date:
        return same_year
    if issue_date.month >= 10:
        months_forward = (month - issue_date.month) % 12
        if 1 <= months_forward <= 3:
            return _valid_date(issue_date.year + 1, month, day)
    return None


def _parse_time(text):
    match = re.search(r"(?<!\d)(\d{1,2})[:.](\d{2})\s*(AM|PM)?", text, re.I)
    if not match:
        return None
    hour = int(match.group(1))
    minute = int(match.group(2))
    period = (match.group(3) or "").upper()
    if period:
        if hour < 1 or hour > 12:
            return None
        if period == "PM" and hour != 12:
            hour += 12
        if period == "AM" and hour == 12:
            hour = 0
    if hour > 23 or minute > 59:
        return None
    try:
        return time(hour, minute)
    except ValueError:
        return None


def _times_from_sentence(sentence):
    matches = list(
        re.finditer(
            r"(?<!\d)(\d{1,2}[:.]\d{2}(?:\s*(?:AM|PM))?)",
            sentence,
            re.I,
        )
    )
    if not matches:
        return None, None
    start = _parse_time(matches[0].group(1))
    end = _parse_time(matches[1].group(1)) if len(matches) > 1 else None
    if start is not None and end is not None and end <= start:
        end = None
    return start, end


def classify(context):
    text = " ".join(context).lower()

    # A single closing/submission date or payment-related date is a deadline.
    if re.search(
        r"\b(last date|final date|deadline|"
        r"must be submitted|applications? must|payment must|"
        r"submit(?:ted)? (?:by|before|until)|"
        r"(?:by|before|until) \d+|"
        r"(?:registration|applications?|admission) "
        r"(?:closes?|ends?|closing)|"
        r"remain open until|fine|penalty|will be charged|per day)\b",
        text,
    ):
        return "deadline"

    # A period during which registration is available.
    if re.search(
        r"\b(registration|registrations|admission|applications?|applying)\b",
        text,
    ):
        return "registration"

    if re.search(
        r"\b(exam|examination|test|quiz|assessment|semester)\b",
        text,
    ):
        return "examination"

    if re.search(
        r"\b(event|programme|program|meeting|workshop|competition|conference|"
        r"seminar|orientation|fest|sports)\b",
        text,
    ):
        return "event"

    return "other"


def _sentences(text):
    return [part.strip() for part in re.split(r"(?<=[.!?])\s+|\n+", text) if part.strip()]


def _irrelevant(sentence):
    lower = sentence.lower()
    relevant = re.search(
        r"\b(exam|submission|registration|application|event|deadline|meeting|payment|semester)\b",
        lower,
    )
    if re.search(
        r"\b(reference|ref(?:erence)?(?:\s*(?:no|number))?|letter no|office order)\b", lower
    ):
        return relevant is None
    if re.search(r"\b(?:dated?|issued?)\s*[:\-]", lower):
        return relevant is None
    return False


def extract_important_dates(pages, upload_date=None):
    issue_date = find_notice_issue_date(pages, upload_date)
    found = []

    for page_number, text in enumerate(pages, start=1):
        sentences = _sentences(text) or [text]
        for index, sentence in enumerate(sentences):
            if _irrelevant(sentence):
                continue

            context = sentences[max(0, index - 1) : min(len(sentences), index + 2)]
            start_time, end_time = _times_from_sentence(sentence)
            consumed = []

            direct_range = re.compile(
                r"(?<!\w)(\d{1,2}"
                + ORDINAL
                + r"?\s+"
                + MONTH_PATTERN
                + r"(?:\s*,?\s*\d{2,4})?)\s*(?:to|through|until|–|—|-)\s*"
                r"(\d{1,2}" + ORDINAL + r"?\s+" + MONTH_PATTERN + r"(?:\s*,?\s*\d{2,4})?)(?!\w)",
                re.I,
            )
            for match in direct_range.finditer(sentence):
                consumed.append((match.start(), match.end()))
                first = parse_explicit_or_missing(match.group(1), issue_date)
                second = parse_explicit_or_missing(match.group(2), first or issue_date)
                if first and second:
                    if second < first:
                        second = _valid_date(first.year + 1, second.month, second.day)
                    if second:
                        found.append(
                            ExtractedDate(
                                first,
                                second,
                                start_time,
                                end_time,
                                start_time is not None,
                                sentence.strip(),
                                page_number,
                                sentence.strip(),
                                classify(context),
                            )
                        )

            # Cross-date range: 28 December 2026 to 5 January 2027.
            full_range = re.compile(
                r"("
                + DAY_FIRST_TOKEN
                + r"|"
                + MONTH_FIRST_TOKEN
                + r"|"
                + NUMERIC_TOKEN
                + r")\s*(?:to|through|until|–|—|-)\s*"
                r"(" + DAY_FIRST_TOKEN + r"|" + MONTH_FIRST_TOKEN + r"|" + NUMERIC_TOKEN + r")",
                re.I,
            )
            for match in full_range.finditer(sentence):
                consumed.append((match.start(), match.end()))
                first = parse_explicit_or_missing(match.group(1), issue_date)
                second = parse_explicit_or_missing(match.group(2), first or issue_date)
                if first and second:
                    if second < first:
                        second = _valid_date(first.year + 1, second.month, second.day)
                    if second:
                        found.append(
                            ExtractedDate(
                                first,
                                second,
                                start_time,
                                end_time,
                                start_time is not None,
                                sentence.strip(),
                                page_number,
                                sentence.strip(),
                                classify(context),
                            )
                        )

            # Same-month shorthand: 5–10 January 2027.
            shorthand = re.compile(
                r"(?<!\d)(\d{1,2})"
                + ORDINAL
                + r"?\s*(?:to|–|—|-)\s*(\d{1,2})"
                + ORDINAL
                + r"?\s+("
                + MONTH_PATTERN
                + r")(?:\s*,?\s*(\d{2,4}))?",
                re.I,
            )
            for match in shorthand.finditer(sentence):
                consumed.append((match.start(), match.end()))
                month = MONTHS[match.group(3).lower()]
                year_text = match.group(4)

                if year_text:
                    year = _resolve_year(year_text)
                    first = _valid_date(year, month, int(match.group(1)))
                else:
                    first = infer_missing_year(
                        int(match.group(1)),
                        month,
                        issue_date,
                    )

                if first:
                    second = _valid_date(first.year, month, int(match.group(2)))
                    if first and second:
                        found.append(
                            ExtractedDate(
                                first,
                                second,
                                start_time,
                                end_time,
                                start_time is not None,
                                sentence.strip(),
                                page_number,
                                sentence.strip(),
                                classify(context),
                            )
                        )

            date_matches = []

            for pattern in (
                re.compile(DAY_FIRST, re.I),
                re.compile(MONTH_FIRST, re.I),
                re.compile(NUMERIC),
            ):
                for match in pattern.finditer(sentence):
                    if any(a <= match.start() < b for a, b in consumed):
                        continue

                    if pattern.pattern == NUMERIC:
                        parsed = _valid_date(
                            _resolve_year(match.group(3)),
                            int(match.group(2)),
                            int(match.group(1)),
                        )
                    else:
                        parsed = parse_explicit_or_missing(match.group(0), issue_date)

                    if parsed:
                        date_matches.append((match, parsed))

            time_matches = list(
                re.finditer(
                    r"(?<!\d)(\d{1,2}[:.]\d{2}(?:\s*(?:AM|PM))?)",
                    sentence,
                    re.I,
                )
            )

            for date_match, parsed in date_matches:
                if len(date_matches) == 1:
                    date_start_time = start_time
                    date_end_time = end_time
                elif time_matches:
                    nearest_time = min(
                        time_matches,
                        key=lambda match: abs(
                            (match.start() + match.end()) / 2
                            - (date_match.start() + date_match.end()) / 2
                        ),
                    )
                    date_start_time = _parse_time(nearest_time.group(1))
                    date_end_time = None
                else:
                    date_start_time = None
                    date_end_time = None

                found.append(
                    ExtractedDate(
                        parsed,
                        None,
                        date_start_time,
                        date_end_time,
                        date_start_time is not None,
                        sentence.strip(),
                        page_number,
                        sentence.strip(),
                        classify(context),
                    )
                )

            # A clearly relevant month/year expression covers the full month.
            month_year = re.compile(
                r"\b(" + MONTH_PATTERN + r")\s+(\d{2,4})\b",
                re.I,
            )
            has_explicit_date = (
                re.search(DAY_FIRST, sentence, re.I)
                or re.search(MONTH_FIRST, sentence, re.I)
                or re.search(NUMERIC, sentence)
            )
            if not has_explicit_date and re.search(
                r"\b(registration|admission|application|exam|examination|semester|"
                r"meeting|event|workshop|programme|submission|deadline)\b",
                sentence.lower(),
            ):
                for match in month_year.finditer(sentence):
                    month = MONTHS[match.group(1).lower()]
                    year = _resolve_year(match.group(2))
                    first = _valid_date(year, month, 1)
                    if first:
                        end = _valid_date(year, month, calendar.monthrange(year, month)[1])
                        found.append(
                            ExtractedDate(
                                first,
                                end,
                                None,
                                None,
                                False,
                                sentence.strip(),
                                page_number,
                                sentence.strip(),
                                classify(context),
                            )
                        )

    unique = {}
    for item in found:
        key = (
            item.start_date,
            item.end_date,
            item.start_time,
            item.end_time,
            item.page_number,
            item.date_type,
        )
        if key not in unique:
            unique[key] = item
    return list(unique.values())
