from datetime import date, time

import pytest

from pdf_toolkit.date_extraction import extract_important_dates


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("5 January 2027", date(2027, 1, 5)),
        ("January 5, 2027", date(2027, 1, 5)),
        ("05 Jan 2027", date(2027, 1, 5)),
        ("5th January 2027", date(2027, 1, 5)),
        ("January 5th, 2027", date(2027, 1, 5)),
        ("05.01.2027", date(2027, 1, 5)),
        ("05/01/2027", date(2027, 1, 5)),
        ("05-01-27", date(2027, 1, 5)),
    ],
)
def test_supported_date_formats(text, expected):
    [item] = extract_important_dates([text])
    assert item.start_date == expected
    assert item.end_date is None


def test_invalid_and_unresolved_dates_are_not_created():
    assert extract_important_dates(["31 February 2027"]) == []
    assert extract_important_dates(["29 February 2026"]) == []
    assert extract_important_dates(["29 February 2028"]) != []
    assert extract_important_dates(["5 January"], upload_date=None) == []


def test_missing_year_rollover_is_conservative():
    issue = date(2026, 12, 20)
    [item] = extract_important_dates(["5 January"], upload_date=issue)
    assert item.start_date == date(2027, 1, 5)
    assert extract_important_dates(["5 June"], upload_date=issue) == []


def test_ranges_include_cross_year_boundary():
    items = extract_important_dates(
        ["28 December 2026 to 5 January"],
        upload_date=date(2026, 12, 20),
    )
    [item] = items
    assert item.start_date == date(2026, 12, 28)
    assert item.end_date == date(2027, 1, 5)


def test_same_month_range():
    [item] = extract_important_dates(["5–10 January 2027"])
    assert item.start_date == date(2027, 1, 5)
    assert item.end_date == date(2027, 1, 10)


def test_time_validation_and_association():
    [item] = extract_important_dates(
        ["Examination 9:30 AM on 5 January 2027"],
    )
    assert item.start_time == time(9, 30)
    assert item.end_time is None
    assert item.date_type == "examination"
    [invalid_time_item] = extract_important_dates(["Examination 25:30 on 5 January 2027"])
    assert invalid_time_item.start_time is None


@pytest.mark.parametrize(
    ("text", "date_type"),
    [
        ("Applications must be submitted by 5 January 2027.", "deadline"),
        ("Registration is from 5 January 2027 to 10 January 2027.", "registration"),
        ("Registration closes on 5 January 2027.", "deadline"),
        ("Applications can be submitted until 5 January 2027.", "deadline"),
        ("Registration ends on 5 January 2027.", "deadline"),
        ("Online registration will remain open until 10 January 2027.", "deadline"),
        ("The last date for online registration is 10 January 2027.", "deadline"),
        ("Examination schedule: 5 January 2027.", "examination"),
        ("Workshop on 5 January 2027.", "event"),
        ("Notice period: 5 January 2027.", "other"),
        ("A pre-placement talk will be held on 16 December 2026 at 18:00.", "event"),
    ],
)
def test_classification(text, date_type):
    items = extract_important_dates([text])
    assert items
    assert all(item.date_type == date_type for item in items)


def test_numeric_date_range():
    [item] = extract_important_dates(["05/01/2027 to 10/01/2027"])

    assert item.start_date == date(2027, 1, 5)
    assert item.end_date == date(2027, 1, 10)


def test_numeric_cross_year_range():
    [item] = extract_important_dates(["28/12/2026 to 05/01/2027"])

    assert item.start_date == date(2026, 12, 28)
    assert item.end_date == date(2027, 1, 5)


@pytest.mark.parametrize(
    "text",
    [
        "05.01.2027 to 10.01.2027",
        "05-01-2027 to 10-01-2027",
    ],
)
def test_numeric_ranges_with_different_separators(text):
    [item] = extract_important_dates([text])

    assert item.start_date == date(2027, 1, 5)
    assert item.end_date == date(2027, 1, 10)


def test_times_are_associated_with_their_respective_dates():
    items = extract_important_dates(
        ["Registration starts on 5 January 2027 at 9:00 AM and ends on 10 January 2027 at 5:00 PM."]
    )

    assert len(items) == 2

    assert items[0].start_date == date(2027, 1, 5)
    assert items[0].start_time == time(9, 0)
    assert items[0].end_time is None

    assert items[1].start_date == date(2027, 1, 10)
    assert items[1].start_time == time(17, 0)
    assert items[1].end_time is None


def test_wrapped_lines_are_treated_as_one_sentence():
    items = extract_important_dates(
        ["Registration opens on 8 December 2026 at 10:00 and closes on 18 December 2026\nat 23:59."]
    )

    assert len(items) == 2
    assert items[0].start_time == time(10, 0)
    assert items[1].start_date == date(2026, 12, 18)
    assert items[1].start_time == time(23, 59)


def test_numbered_list_items_remain_separate():
    items = extract_important_dates(
        [
            "1. Registration opens on 8 December 2026.\n"
            "2. The pre-placement talk will be held on 16 December 2026."
        ]
    )

    assert len(items) == 2
    assert items[0].date_type == "registration"
    assert items[1].date_type == "event"


def test_numbered_table_rows_remain_separate():
    items = extract_important_dates(
        [
            "1 Admission cum Academic Registration for new students "
            "14.07.2026 Tuesday\n"
            "2 Academic Registration for existing students in physical mode "
            "14.07.2026 15.07.2026 Tuesday - Wednesday\n"
            "3 Orientation Program for new students 15.07.2026 Wednesday"
        ]
    )

    assert len(items) == 3

    # Row 1: Single registration date.
    assert items[0].start_date == date(2026, 7, 14)
    assert items[0].end_date is None
    assert items[0].date_type == "registration"

    # Row 2: One registration period covering two dates.
    assert items[1].start_date == date(2026, 7, 14)
    assert items[1].end_date == date(2026, 7, 15)
    assert items[1].date_type == "registration"

    # Row 3: Single orientation date.
    assert items[2].start_date == date(2026, 7, 15)
    assert items[2].end_date is None
    assert items[2].date_type == "event"


def test_start_and_end_times_for_single_date():
    [item] = extract_important_dates(["Examination on 5 January 2027 from 9:00 AM to 11:00 AM."])

    assert item.start_date == date(2027, 1, 5)
    assert item.start_time == time(9, 0)
    assert item.end_time == time(11, 0)


def test_multiple_dates_without_times_remain_untimed():
    items = extract_important_dates(
        ["Registration starts on 5 January 2027 and ends on 10 January 2027."]
    )

    assert len(items) == 2
    assert all(item.start_time is None for item in items)
    assert all(item.end_time is None for item in items)


def test_shorthand_range_infers_next_year():
    items = extract_important_dates(
        [
            "Dated: 20 December 2026.",
            "Registration will remain open from 5–10 January.",
        ]
    )

    assert len(items) == 1
    assert items[0].start_date == date(2027, 1, 5)
    assert items[0].end_date == date(2027, 1, 10)


def test_notice_issue_date_is_not_extracted_as_important_date():
    items = extract_important_dates(
        [
            "TPC/2026/REG/12 Dated: 3 December 2026",
            "Registration opens on 8 December 2026 at 10:00.",
        ]
    )

    assert len(items) == 1
    assert items[0].start_date == date(2026, 12, 8)
    assert items[0].date_type == "registration"


def test_foundation_day_is_classified_as_event():
    [item] = extract_important_dates(["Institute Foundation Day 25.11.2026 Wednesday"])

    assert item.date_type == "event"


def test_unknown_named_events_are_not_assumed_to_be_events():
    items = extract_important_dates(
        [
            "1 Sangram 2026 03.10.2026 - 04.10.2026",
            "2 Thomso 2026 09.10.2026 - 11.10.2026",
        ]
    )

    assert len(items) == 2
    assert all(item.date_type == "other" for item in items)


def test_submission_period_is_not_automatically_a_deadline():
    [item] = extract_important_dates(
        ["Submission of the feedback/response form 05.11.2026 - 11.11.2026"]
    )

    assert item.date_type == "other"


def test_adjacent_dates_in_ordinary_sentence_are_not_combined_as_range():
    items = extract_important_dates(["The events are scheduled on 14.07.2026 15.07.2026."])

    assert len(items) == 2
    assert items[0].start_date == date(2026, 7, 14)
    assert items[0].end_date is None
    assert items[1].start_date == date(2026, 7, 15)
    assert items[1].end_date is None
