import React, { useEffect, useMemo, useRef, useState } from "react";

import PdfViewer from "./PdfViewer.jsx";
import {
  buildPoints,
  mapPosition,
  readPosition,
  scrollerOf,
  scrollToPosition,
} from "./syncScroll.js";
import useCompare from "./useCompare.js";
import useDocument from "./useDocument.js";

function toHighlights(changes, side, activeIndex) {
  const boxes = [];
  changes.forEach((change, idx) => {
    const list = side === "old" ? change.oldBoxes : change.newBoxes;
    const active = idx === activeIndex;
    for (const box of list) {
      boxes.push({
        id: `${change.id}-${box.page}-${box.x}-${box.y}`,
        type: change.type,
        page: box.page,
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        active,
      });
    }
  });
  return boxes;
}

export default function PdfCompare({
  oldUrl,
  newUrl,
  oldTitle = "Old version",
  newTitle = "New version",
  theme = "light",
  className,
  style,
}) {
  const oldDoc = useDocument(oldUrl);
  const newDoc = useDocument(newUrl);
  const compareKey = oldUrl && newUrl ? `${oldUrl}::${newUrl}` : null;
  const { loading, result, error: diffError } = useCompare(oldDoc.pdf, newDoc.pdf, compareKey);
  const error = oldDoc.error || newDoc.error || diffError;
  const [activeIndex, setActiveIndex] = useState(0);
  const [mobileSide, setMobileSide] = useState("new");

  const changes = useMemo(() => (result ? result.changes : []), [result]);
  const safeIndex = changes.length > 0 ? Math.min(activeIndex, changes.length - 1) : 0;
  const activeChange = changes[safeIndex] || null;

  const oldHighlights = useMemo(
    () => toHighlights(changes, "old", safeIndex),
    [changes, safeIndex],
  );
  const newHighlights = useMemo(
    () => toHighlights(changes, "new", safeIndex),
    [changes, safeIndex],
  );

  const [syncScroll, setSyncScroll] = useState(true);
  const points = useMemo(() => buildPoints(result?.anchors || []), [result]);
  const oldPane = useRef(null);
  const newPane = useRef(null);
  // The side the reader is scrolling. Only its scrolls move the other one, so
  // the two can't chase each other, and a jump to a change isn't undone.
  const driver = useRef(null);
  // On a phone, where to be once the other side is shown.
  const pending = useRef(null);
  const paneOf = (side) => (side === "old" ? oldPane : newPane).current;

  // The position on the other side that matches what `side` shows.
  function matching(side) {
    const position = readPosition(scrollerOf(paneOf(side)));
    if (position === null || !points.length) return null;
    return mapPosition(points, position, side === "old" ? 0 : 1);
  }

  function follow(side) {
    const source = scrollerOf(paneOf(side));
    const target = scrollerOf(paneOf(side === "old" ? "new" : "old"));
    const position = matching(side);
    if (position === null || !target) return;
    if (source.scrollTop <= 0) target.scrollTop = 0;
    else scrollToPosition(target, position);
  }

  // Each pane names its side in data-side. These are passed straight to the
  // elements, so the refs are only touched in events, never while rendering.
  function drive(event) {
    driver.current = event.currentTarget.dataset.side;
  }

  function onPaneScroll(event) {
    const { side } = event.currentTarget.dataset;
    if (!syncScroll || driver.current !== side) return;
    if (event.target === scrollerOf(event.currentTarget)) follow(side);
  }

  function showChange(index) {
    driver.current = null;
    setActiveIndex(index);
  }

  function toggleSync() {
    setSyncScroll(!syncScroll);
    if (!syncScroll) follow(driver.current || mobileSide);
  }

  function showSide(side) {
    if (side === mobileSide) return;
    const position = syncScroll ? matching(mobileSide) : null;
    pending.current = position === null ? null : { side, position };
    driver.current = null;
    setMobileSide(side);
  }

  useEffect(() => {
    const wanted = pending.current;
    if (!wanted || wanted.side !== mobileSide) return undefined;
    const pane = wanted.side === "old" ? oldPane : newPane;
    const apply = () => scrollToPosition(scrollerOf(pane.current), wanted.position);
    // Again a moment later: the side that was hidden lays its pages out anew.
    const frame = requestAnimationFrame(apply);
    const timer = setTimeout(apply, 150);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [mobileSide]);

  let statusText = "Comparing…";
  if (error) {
    statusText = `Couldn't compare: ${error.message}`;
  } else if (!loading && result) {
    if (result.status === "scanned") {
      statusText = "One or both PDFs are scans without selectable text.";
    } else if (result.status === "unrelated") {
      statusText = "These documents have very little text in common.";
    } else if (changes.length === 0) {
      statusText = "No text changes found.";
    } else {
      const { added, removed, changed } = result.summary;
      statusText = `Change ${safeIndex + 1} of ${changes.length} (${added} added, ${removed} removed, ${changed} changed)`;
    }
    if (result.truncated && result.status === "ok") {
      statusText += " — line-level comparison (less precise).";
    }
  }

  return (
    <div
      className={className ? `ptk-compare ${className}` : "ptk-compare"}
      data-theme={theme}
      style={style}
    >
      <div className="ptk-compare-bar">
        <div className="ptk-compare-nav">
          <button
            type="button"
            className="ptk-button"
            onClick={() => showChange(Math.max(0, safeIndex - 1))}
            disabled={changes.length === 0 || safeIndex <= 0}
            aria-label="Previous change"
            title="Previous change"
          >
            ‹
          </button>
          <span className="ptk-compare-status">{statusText}</span>
          <button
            type="button"
            className="ptk-button"
            onClick={() => showChange(Math.min(changes.length - 1, safeIndex + 1))}
            disabled={changes.length === 0 || safeIndex >= changes.length - 1}
            aria-label="Next change"
            title="Next change"
          >
            ›
          </button>
        </div>

        <button
          type="button"
          className="ptk-button ptk-compare-sync"
          onClick={toggleSync}
          aria-pressed={syncScroll}
        >
          Sync scrolling: {syncScroll ? "On" : "Off"}
        </button>

        <div className="ptk-compare-toggle" role="group" aria-label="Version">
          <button
            type="button"
            className={mobileSide === "old" ? "ptk-button ptk-toggle-active" : "ptk-button"}
            onClick={() => showSide("old")}
          >
            Old
          </button>
          <button
            type="button"
            className={mobileSide === "new" ? "ptk-button ptk-toggle-active" : "ptk-button"}
            onClick={() => showSide("new")}
          >
            New
          </button>
        </div>
      </div>

      <div className="ptk-compare-panes" data-mobile-side={mobileSide}>
        <section
          ref={oldPane}
          className="ptk-compare-pane ptk-compare-pane-old"
          aria-label={oldTitle}
          data-side="old"
          onWheelCapture={drive}
          onPointerDownCapture={drive}
          onTouchStartCapture={drive}
          onKeyDownCapture={drive}
          onScrollCapture={onPaneScroll}
        >
          <div className="ptk-compare-pane-title">{oldTitle}</div>
          <PdfViewer
            url={oldUrl}
            document={oldDoc}
            regionLabel="Old version pages"
            theme={theme}
            highlights={oldHighlights}
            focusPage={activeChange ? activeChange.oldPage : null}
          />
        </section>
        <section
          ref={newPane}
          className="ptk-compare-pane ptk-compare-pane-new"
          aria-label={newTitle}
          data-side="new"
          onWheelCapture={drive}
          onPointerDownCapture={drive}
          onTouchStartCapture={drive}
          onKeyDownCapture={drive}
          onScrollCapture={onPaneScroll}
        >
          <div className="ptk-compare-pane-title">{newTitle}</div>
          <PdfViewer
            url={newUrl}
            document={newDoc}
            regionLabel="New version pages"
            theme={theme}
            highlights={newHighlights}
            focusPage={activeChange ? activeChange.newPage : null}
          />
        </section>
      </div>
    </div>
  );
}
