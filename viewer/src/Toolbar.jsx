import React from "react";

import { ZOOM_STEPS } from "./layout.js";

export default function Toolbar({
  page,
  pageCount,
  scale,
  downloadUrl,
  onPrevious,
  onNext,
  onZoomIn,
  onZoomOut,
}) {
  const ready = pageCount > 0;

  return (
    <div className="ptk-toolbar">
      <div className="ptk-toolbar-group ptk-page-controls">
        <button
          type="button"
          className="ptk-button"
          onClick={onPrevious}
          disabled={!ready || page <= 1}
          aria-label="Previous page"
          title="Previous page"
        >
          <svg className="ptk-icon" aria-hidden="true" focusable="false" viewBox="0 0 24 24">
            <path d="m15 18-6-6 6-6" />
          </svg>
        </button>
        <span className="ptk-page-number">{ready ? `${page} / ${pageCount}` : "–"}</span>
        <button
          type="button"
          className="ptk-button"
          onClick={onNext}
          disabled={!ready || page >= pageCount}
          aria-label="Next page"
          title="Next page"
        >
          <svg className="ptk-icon" aria-hidden="true" focusable="false" viewBox="0 0 24 24">
            <path d="m9 18 6-6-6-6" />
          </svg>
        </button>
      </div>

      <span className="ptk-spacer" />

      <div className="ptk-toolbar-group ptk-zoom-controls">
        <button
          type="button"
          className="ptk-button"
          onClick={onZoomOut}
          disabled={!ready || scale <= ZOOM_STEPS[0]}
          aria-label="Zoom out"
          title="Zoom out"
        >
          <svg className="ptk-icon" aria-hidden="true" focusable="false" viewBox="0 0 24 24">
            <path d="M5 12h14" />
          </svg>
        </button>
        <span className="ptk-zoom">{ready ? `${Math.round(scale * 100)}%` : ""}</span>
        <button
          type="button"
          className="ptk-button"
          onClick={onZoomIn}
          disabled={!ready || scale >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}
          aria-label="Zoom in"
          title="Zoom in"
        >
          <svg className="ptk-icon" aria-hidden="true" focusable="false" viewBox="0 0 24 24">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
      </div>

      {downloadUrl && (
        <a className="ptk-button ptk-download" href={downloadUrl} download>
          <svg className="ptk-icon" aria-hidden="true" focusable="false" viewBox="0 0 24 24">
            <path d="M12 3v12m-5-5 5 5 5-5M5 17v4h14v-4" />
          </svg>
          Download
        </a>
      )}
    </div>
  );
}
