import re
from datetime import date, time

import pytest
from django.urls import reverse

from pdf_toolkit.models import Document, ImportantDate


@pytest.fixture
def fee(add_sample):
    return add_sample("hostel-fee-spring-2027.pdf", title="Hostel fee")


def test_calendar_all_day_and_timed_events(client, db):
    document = Document.objects.create(title="Calendar")
    ImportantDate.objects.create(
        document=document,
        start_date=date(2026, 12, 24),
        end_date=date(2026, 12, 25),
        has_time=False,
        label="Winter, workshop; Session\\One",
        page_number=1,
        source_text="Workshop on 24 December to 25 December",
        date_type="event",
    )
    ImportantDate.objects.create(
        document=document,
        start_date=date(2027, 1, 5),
        start_time=time(17, 0),
        has_time=True,
        label="Fee deadline",
        page_number=1,
        source_text="Deadline at 5:00 PM",
        date_type="deadline",
    )

    response = client.get(reverse("pdf_toolkit:document-calendar", args=[document.pk]))

    assert response.status_code == 200
    assert response["Content-Type"].startswith("text/calendar")
    assert "attachment;" in response["Content-Disposition"]
    assert "calendar-important-dates.ics" in response["Content-Disposition"]
    body = response.content.decode()
    assert body.startswith("BEGIN:VCALENDAR\r\n")
    assert body.endswith("END:VCALENDAR\r\n")
    assert body.count("BEGIN:VEVENT") == 2
    assert len(re.findall(r"DTSTAMP:\d{8}T\d{6}Z", body)) == 2
    assert "BEGIN:VTIMEZONE\r\n" in body
    assert "TZID:Asia/Kolkata\r\n" in body
    assert "TZOFFSETFROM:+0530\r\n" in body
    assert "TZOFFSETTO:+0530\r\n" in body
    assert "TZNAME:IST\r\n" in body
    assert "DTSTART;VALUE=DATE:20261224\r\n" in body
    assert "DTEND;VALUE=DATE:20261226\r\n" in body
    assert "DTSTART;TZID=Asia/Kolkata:20270105T163000\r\n" in body
    assert "DTEND;TZID=Asia/Kolkata:20270105T170000\r\n" in body
    assert r"Winter\, workshop\; Session\\One" in body


def test_calendar_empty_document(client, db):
    document = Document.objects.create(title="No dates")
    response = client.get(reverse("pdf_toolkit:document-calendar", args=[document.pk]))
    body = response.content.decode()
    assert response.status_code == 200
    assert "BEGIN:VEVENT" not in body


def test_calendar_missing_document(client, db):
    response = client.get(reverse("pdf_toolkit:document-calendar", args=[999]))
    assert response.status_code == 404


def test_calendar_login_required(client, fee, settings, django_user_model):
    settings.PDF_TOOLKIT_LOGIN_REQUIRED = True
    response = client.get(reverse("pdf_toolkit:document-calendar", args=[fee.pk]))
    assert response.status_code == 401
    client.force_login(django_user_model.objects.create_user("student"))
    assert client.get(reverse("pdf_toolkit:document-calendar", args=[fee.pk])).status_code == 200


def test_calendar_uid_is_stable_after_recreation(client, fee):
    item = ImportantDate.objects.create(
        document=fee,
        start_date=date(2027, 1, 5),
        has_time=False,
        label="Stable event",
        page_number=1,
        source_text="5 January 2027",
        date_type="event",
    )
    url = reverse("pdf_toolkit:document-calendar", args=[fee.pk])

    first = client.get(url).content.decode()
    first_uid = first.split("UID:", 1)[1].split("\r\n", 1)[0]

    old_id = item.pk
    item.delete()

    recreated = ImportantDate.objects.create(
        document=fee,
        start_date=date(2027, 1, 5),
        has_time=False,
        label="Stable event",
        page_number=1,
        source_text="5 January 2027",
        date_type="event",
    )

    assert recreated.pk != old_id

    second = client.get(url).content.decode()
    second_uid = second.split("UID:", 1)[1].split("\r\n", 1)[0]

    assert first_uid == second_uid
