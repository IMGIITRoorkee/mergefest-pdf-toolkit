import React, { useEffect, useRef } from "react";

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

function SearchIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="m10.5 10.5 3.5 3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export default function Toolbar({
  title,
  compact = false,
  page,
  pageCount,
  scale,
  downloadUrl,
  fileName,
  searchOpen = false,
  searchFocusKey = 0,
  searchQuery = "",
  matchCount = 0,
  activeMatch = 0,
  searching = false,
  onPrevious,
  onNext,
  onZoomIn,
  onZoomOut,
  onOpenSearch,
  onCloseSearch,
  onSearchQueryChange,
  onNextMatch,
  onPreviousMatch,
}) {
  const ready = pageCount > 0;
  const downloadName = sanitizeFileName(fileName);
  const inputRef = useRef(null);

  useEffect(() => {
    if (searchOpen && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [searchOpen, searchFocusKey]);

  function handleSearchKeyDown(event) {
    if (event.key === "Enter") {
      event.preventDefault();
      if (event.shiftKey) onPreviousMatch?.();
      else onNextMatch?.();
    } else if (event.key === "Escape") {
      event.preventDefault();
      onCloseSearch?.();
    }
  }

  let matchLabel = "";
  if (searchQuery.trim()) {
    if (matchCount > 0) matchLabel = `${activeMatch} of ${matchCount}`;
    else if (searching) matchLabel = "Searching…";
    else matchLabel = "No matches";
  }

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
      <span className="ptk-page-number">{ready ? `${page} / ${pageCount}` : "–"}</span>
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

      <button
        type="button"
        className="ptk-button"
        onClick={searchOpen ? onCloseSearch : onOpenSearch}
        disabled={!ready}
        aria-label="Find in document"
        aria-expanded={searchOpen}
        title="Find in document"
      >
        <SearchIcon />
      </button>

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

      {searchOpen && (
        <div className="ptk-search-bar" role="search">
          <input
            ref={inputRef}
            type="search"
            className="ptk-search-input"
            value={searchQuery}
            onChange={(event) => onSearchQueryChange?.(event.target.value)}
            onKeyDown={handleSearchKeyDown}
            placeholder="Find in document"
            aria-label="Find in document"
          />
          <span className="ptk-search-count" aria-live="polite">
            {matchLabel}
          </span>
          <button
            type="button"
            className="ptk-button"
            onClick={onPreviousMatch}
            disabled={matchCount === 0}
            aria-label="Previous match"
            title="Previous match"
          >
            ↑
          </button>
          <button
            type="button"
            className="ptk-button"
            onClick={onNextMatch}
            disabled={matchCount === 0}
            aria-label="Next match"
            title="Next match"
          >
            ↓
          </button>
          <button
            type="button"
            className="ptk-button"
            onClick={onCloseSearch}
            aria-label="Close search"
            title="Close search"
          >
            ✕
          </button>
        </div>
      )}
    </div>
  );
}
