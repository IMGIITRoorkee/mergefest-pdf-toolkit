
"""Protect important-date extraction precision and recall.

Run with: pytest tests/test_date_evaluation.py -v
"""

from evaluation.evaluate import (
    ANNOTATIONS_FILE,
    SOURCES_FILE,
    evaluate_notice,
    load_json,
)

# Current overall PR results. Raise these when extraction improves; never lower them.
MIN_PRECISION = 88 / 116
MIN_RECALL = 88 / 88


def test_date_extraction_precision_and_recall_do_not_drop():
    annotations_data = load_json(ANNOTATIONS_FILE)
    sources_data = load_json(SOURCES_FILE)

    # Support both one annotation object and a list of annotation objects.
    if isinstance(annotations_data, dict):
        annotation_sets = [annotations_data]
    else:
        annotation_sets = annotations_data

    results = [
        evaluate_notice(
            annotation_data["notice_id"],
            annotation_data,
            sources_data,
        )
        for annotation_data in annotation_sets
    ]

    total_predictions = sum(item["predictions"] for item in results)
    total_annotations = sum(item["annotations"] for item in results)
    total_matched = sum(item["matched"] for item in results)

    precision = (
        total_matched / total_predictions if total_predictions else 0.0
    )
    recall = (
        total_matched / total_annotations if total_annotations else 0.0
    )

    assert precision >= MIN_PRECISION, (
        f"Precision dropped: {precision:.2%}; "
        f"minimum expected: {MIN_PRECISION:.2%}"
    )

    assert recall >= MIN_RECALL, (
        f"Recall dropped: {recall:.2%}; "
        f"minimum expected: {MIN_RECALL:.2%}"
    )
