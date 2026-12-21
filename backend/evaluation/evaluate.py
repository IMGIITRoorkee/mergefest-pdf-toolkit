import json
import re
from pathlib import Path

from pdf_toolkit.date_extraction import extract_important_dates

DATASET_DIR = Path(__file__).parent / "dataset"
ANNOTATIONS_FILE = DATASET_DIR / "annotations.json"
SOURCES_FILE = DATASET_DIR / "sources.json"


def load_json(path):
    with path.open(encoding="utf-8") as file:
        return json.load(file)


def load_pages(path):
    """Read extracted text and separate it using PAGE markers."""
    content = path.read_text(encoding="utf-8")

    matches = list(re.finditer(r"^--- PAGE (\d+) ---\s*$", content, re.MULTILINE))

    if not matches:
        raise ValueError(f"No page markers found in {path}")

    pages = []

    for index, match in enumerate(matches):
        start = match.end()
        end = matches[index + 1].start() if index + 1 < len(matches) else len(content)
        pages.append(content[start:end].strip())

    return pages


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
    pages = load_pages(text_path)

    predictions = extract_important_dates(pages)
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

    precision = true_positives / len(predictions) if predictions else 0.0
    recall = true_positives / len(annotations) if annotations else 0.0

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
        "pages": len(pages),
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
        print(f"Pages: {result['pages']}")
        print(f"Predictions: {result['predictions']}")
        print(f"Manual annotations: {result['annotations']}")
        print(f"Matched: {result['matched']}")
        print(f"False positives: {result['false_positives']}")
        print(f"False negatives: {result['false_negatives']}")
        print(f"Precision: {result['precision']:.2%}")
        print(f"Recall: {result['recall']:.2%}")
        print(f"Date-type accuracy: {result['date_type_accuracy']:.2%}")
        print("\nUnmatched predictions:")
        for item in result["unmatched_predictions"]:
            print(
                f"  {item.start_date} | "
                f"{item.label} | "
                f"Type: {item.date_type} | "
                f"Page: {item.page_number}"
            )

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
