import React from "react";

import { ZOOM_STEPS } from "./layout.js";

function sanitizeFileName(name) {
  if (typeof name !== "string") return undefined;
  const cleaned = Array.from(name, (ch) => (ch.charCodeAt(0) < 32 ? "-" : ch))
    .join("")
    .replace(/[<>:"/\\|?*]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return undefined;
  return cleaned.toLowerCase().endsWith(".pdf") ? cleaned : `${cleaned}.pdf`;
}

function DownloadIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path
        d="M8 1.5v8.5M4.5 6.5 8 10l3.5-3.5M2.5 11.5v2h11v-2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// Only whole numbers count. Anything else puts the current page back.
const WHOLE_NUMBER = /^\s*-?\d+\s*$/;

function PageBox({ page, pageCount, onGoToPage }) {
  const [draft, setDraft] = React.useState(null);

  function finish(event) {
    if (WHOLE_NUMBER.test(draft ?? "")) onGoToPage(Number(draft));
    setDraft(null);
    event.currentTarget.blur();
  }

  return (
    <span className="ptk-page-number">
      <input
        className="ptk-page-input"
        type="text"
        inputMode="numeric"
        aria-label="Page"
        size={String(pageCount).length}
        value={draft ?? String(page)}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") finish(event);
          if (event.key === "Escape") {
            setDraft(null);
            event.currentTarget.blur();
          }
        }}
        onBlur={() => setDraft(null)}
      />
      {` / ${pageCount}`}
    </span>
  );
}

export default function Toolbar({
  title,
  compact = false,
  page,
  pageCount,
  scale,
  downloadUrl,
  fullscreen,
  canFullscreen,
  fileName,
  onPrevious,
  onNext,
  onGoToPage,
  onZoomIn,
  onZoomOut,
  onToggleFullscreen,
}) {
  const ready = pageCount > 0;
  const downloadName = sanitizeFileName(fileName);

  return (
    <div className={compact ? "ptk-toolbar ptk-toolbar-compact" : "ptk-toolbar"}>
      <button
        type="button"
        className="ptk-button"
        onClick={onPrevious}
        disabled={!ready || page <= 1}
        aria-label="Previous page"
        title="Previous page"
      >
        ‹
      </button>
      {ready ? (
        <PageBox page={page} pageCount={pageCount} onGoToPage={onGoToPage} />
      ) : (
        <span className="ptk-page-number">–</span>
      )}
      <button
        type="button"
        className="ptk-button"
        onClick={onNext}
        disabled={!ready || page >= pageCount}
        aria-label="Next page"
        title="Next page"
      >
        ›
      </button>

      {title ? (
        <span className="ptk-title" title={title} dir="auto">
          {title}
        </span>
      ) : (
        <span className="ptk-spacer" />
      )}

      <button
        type="button"
        className="ptk-button"
        onClick={onZoomOut}
        disabled={!ready || scale <= ZOOM_STEPS[0]}
        aria-label="Zoom out"
        title="Zoom out"
      >
        −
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
        +
      </button>

      {canFullscreen && (
        <button
          type="button"
          className="ptk-button"
          onClick={onToggleFullscreen}
          aria-label={fullscreen ? "Exit full screen" : "Full screen"}
          title={fullscreen ? "Exit full screen" : "Full screen"}
        >
          {fullscreen ? "✕" : "⛶"}
        </button>
      )}

      {downloadUrl &&
        (compact ? (
          <a
            className="ptk-button ptk-download"
            href={downloadUrl}
            download={downloadName ?? true}
            aria-label="Download"
            title="Download"
          >
            <DownloadIcon />
          </a>
        ) : (
          <a className="ptk-button ptk-download" href={downloadUrl} download={downloadName ?? true}>
            Download
          </a>
        ))}
    </div>
  );
}
