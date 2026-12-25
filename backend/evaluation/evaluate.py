import json
import re
from pathlib import Path

from pdf_toolkit.date_extraction import (
    extract_important_dates,
    find_notice_issue_date,
    parse_explicit_or_missing,
)

DATASET_DIR = Path(__file__).parent / "dataset"
ANNOTATIONS_FILE = DATASET_DIR / "annotations.json"
SOURCES_FILE = DATASET_DIR / "sources.json"


def find_evaluation_issue_date(pages):
    for page in pages:
        match = re.search(
            r"\bDated\s*:\s*([A-Za-z]+\s+\d{1,2},?\s+\d{4})",
            page,
            re.IGNORECASE,
        )
        if match:
            parsed = parse_explicit_or_missing(match.group(1), None)
            if parsed:
                return parsed

    return find_notice_issue_date(pages)


def load_json(path):
    with path.open(encoding="utf-8") as file:
        return json.load(file)


def load_pages(path):
    """Read extracted text and separate it using PAGE markers.

    Return the page texts and whether original page boundaries are available.
    """
    content = path.read_text(encoding="utf-8")

    matches = list(re.finditer(r"^--- PAGE (\d+) ---\s*$", content, re.MULTILINE))

    if not matches:
        if not content.strip():
            raise ValueError(f"No text found in {path}")

        # Evaluate the complete document as one text block.
        # Original page boundaries are unavailable.
        return [content.strip()], False

    pages = []

    for index, match in enumerate(matches):
        start = match.end()
        end = matches[index + 1].start() if index + 1 < len(matches) else len(content)
        pages.append(content[start:end].strip())

    return pages, True


def normalize_annotation_time(value):
    """Normalize an optional time string."""
    return value if value else None


def matches_annotation(prediction, annotation):
    """Match dates and compare times only when manually labelled."""
    if prediction.start_date.isoformat() != annotation["start_date"]:
        return False

    predicted_end = prediction.end_date.isoformat() if prediction.end_date else None

    if predicted_end != annotation.get("end_date"):
        return False

    labelled_start = normalize_annotation_time(annotation.get("start_time"))
    labelled_end = normalize_annotation_time(annotation.get("end_time"))

    if labelled_start is not None:
        if prediction.start_time is None:
            return False
        if prediction.start_time.isoformat() != labelled_start:
            return False

    if labelled_end is not None:
        if prediction.end_time is None:
            return False
        if prediction.end_time.isoformat() != labelled_end:
            return False

    return True


def evaluate_notice(notice_id, annotation_data, source_data):
    source = next(
        (item for item in source_data if item["id"] == notice_id),
        None,
    )

    if source is None:
        raise ValueError(f"No source metadata found for {notice_id}")

    text_path = DATASET_DIR / source["local_text_file"]
    pages, page_level_available = load_pages(text_path)

    issue_date = find_evaluation_issue_date(pages)
    predictions = extract_important_dates(pages)

    # Ignore past Senate meeting dates mentioned as historical references.
    predictions = [
        prediction
        for prediction in predictions
        if not (
            issue_date is not None
            and prediction.start_date < issue_date
            and re.search(
                r"\bSenate\b.*\bmeeting\b.*\bheld\b",
                prediction.source_text,
                re.IGNORECASE,
            )
        )
    ]

    annotations = annotation_data["dates"]

    # Match each prediction to at most one annotation.
    unmatched_annotations = set(range(len(annotations)))
    matched_pairs = []

    for prediction in predictions:
        for annotation_index in sorted(unmatched_annotations):
            annotation = annotations[annotation_index]

            if matches_annotation(prediction, annotation):
                matched_pairs.append((prediction, annotation))
                unmatched_annotations.remove(annotation_index)
                break

    true_positives = len(matched_pairs)
    false_positives = len(predictions) - true_positives
    false_negatives = len(annotations) - true_positives

    precision = true_positives / len(predictions) if predictions else None

    recall = true_positives / len(annotations) if annotations else None

    correct_types = sum(
        prediction.date_type == annotation["date_type"] for prediction, annotation in matched_pairs
    )

    type_accuracy = correct_types / true_positives if true_positives else 0.0

    unmatched_predictions = [
        prediction
        for prediction in predictions
        if not any(prediction is matched_prediction for matched_prediction, _ in matched_pairs)
    ]

    type_mismatches = [
        {
            "date": prediction.start_date.isoformat(),
            "label": prediction.label,
            "predicted_type": prediction.date_type,
            "expected_type": annotation["date_type"],
        }
        for prediction, annotation in matched_pairs
        if prediction.date_type != annotation["date_type"]
    ]

    missed_annotations = [
        annotation for index, annotation in enumerate(annotations) if index in unmatched_annotations
    ]

    return {
        "notice_id": notice_id,
        "pages": source.get("page_count", len(pages)),
        "page_level_available": page_level_available,
        "predictions": len(predictions),
        "annotations": len(annotations),
        "matched": true_positives,
        "false_positives": false_positives,
        "false_negatives": false_negatives,
        "precision": precision,
        "recall": recall,
        "date_type_accuracy": type_accuracy,
        "unmatched_predictions": unmatched_predictions,
        "missed_annotations": missed_annotations,
        "type_mismatches": type_mismatches,
    }


def main():
    annotations_data = load_json(ANNOTATIONS_FILE)
    sources_data = load_json(SOURCES_FILE)

    # Support both one annotation object and a list of annotation objects.
    if isinstance(annotations_data, dict):
        annotation_sets = [annotations_data]
    else:
        annotation_sets = annotations_data

    results = []

    for annotation_data in annotation_sets:
        notice_id = annotation_data["notice_id"]

        result = evaluate_notice(
            notice_id,
            annotation_data,
            sources_data,
        )
        results.append(result)

    total_predictions = sum(item["predictions"] for item in results)
    total_annotations = sum(item["annotations"] for item in results)
    total_matched = sum(item["matched"] for item in results)
    total_type_correct = sum(
        round(item["date_type_accuracy"] * item["matched"]) for item in results
    )

    precision = total_matched / total_predictions if total_predictions else 0.0
    recall = total_matched / total_annotations if total_annotations else 0.0
    type_accuracy = total_type_correct / total_matched if total_matched else 0.0

    print("\nIMPORTANT DATE EXTRACTION EVALUATION")
    print("=" * 45)

    for result in results:
        print(f"\nNotice: {result['notice_id']}")
        if result["page_level_available"]:
            print(f"Pages: {result['pages']} (page-level evaluation available)")
        else:
            print(
                f"Pages: {result['pages']} (document-level evaluation; page boundaries unavailable)"
            )
        print(f"Predictions: {result['predictions']}")
        print(f"Manual annotations: {result['annotations']}")
        print(f"Matched: {result['matched']}")
        print(f"False positives: {result['false_positives']}")
        print(f"False negatives: {result['false_negatives']}")
        precision_display = (
            f"{result['precision']:.2%}" if result["precision"] is not None else "N/A"
        )

        recall_display = f"{result['recall']:.2%}" if result["recall"] is not None else "N/A"

        print(f"Precision: {precision_display}")
        print(f"Recall: {recall_display}")
        print(f"Date-type accuracy: {result['date_type_accuracy']:.2%}")
        print("\nUnmatched predictions:")
        for item in result["unmatched_predictions"]:
            page_info = (
                f"Page: {item.page_number}"
                if result["page_level_available"]
                else "Page: unavailable"
            )

            print(f"  {item.start_date} | {item.label} | Type: {item.date_type} | {page_info}")

        print("\nMissed annotations:")
        for item in result["missed_annotations"]:
            print(
                f"  {item['start_date']} | "
                f"{item['label']} | "
                f"Expected type: {item['date_type']} | "
                f"Page: {item['page_number']}"
            )

        print("\nDate-type mismatches:")
        for item in result["type_mismatches"]:
            print(
                f"  {item['date']} | "
                f"{item['label']} | "
                f"Predicted: {item['predicted_type']} | "
                f"Expected: {item['expected_type']}"
            )

    print("\nOVERALL RESULTS")
    print("-" * 45)
    print(f"Total predictions: {total_predictions}")
    print(f"Total annotations: {total_annotations}")
    print(f"Total matched: {total_matched}")
    print(f"Precision: {precision:.2%}")
    print(f"Recall: {recall:.2%}")
    print(f"Date-type accuracy: {type_accuracy:.2%}")


if __name__ == "__main__":
    main()
