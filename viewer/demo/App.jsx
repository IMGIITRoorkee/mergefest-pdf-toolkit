import React, { useEffect, useRef, useState } from "react";

import { PdfThumbnail, PdfViewer } from "../src/index.js";
import { MAX_ZOOM, MIN_ZOOM, clampZoom } from "../src/layout.js";
import { loadNotices, noticeHash, readNoticeHash, searchNotices } from "./notices.js";
import { highlight } from "./highlight.jsx";

const ZOOM_STORAGE_KEY = "pdf-toolkit-zoom";

function readSavedZoom() {
  try {
    const raw = window.localStorage.getItem(ZOOM_STORAGE_KEY);
    if (!raw || raw === "fit-width") return "fit-width";
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      return clampZoom(parsed);
    }
    return "fit-width";
  } catch {
    return "fit-width";
  }
}

function saveZoomPreference(value) {
  try {
    if (value === "fit-width") {
      window.localStorage.setItem(ZOOM_STORAGE_KEY, "fit-width");
      return;
    }
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      window.localStorage.setItem(ZOOM_STORAGE_KEY, String(clampZoom(value)));
    }
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}

function formatDate(value) {
  return new Date(value).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export default function App() {
  const [notices, setNotices] = useState(null);
  const [searchable, setSearchable] = useState(false);
  const [open, setOpen] = useState(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState(null);
  const [searchError, setSearchError] = useState(null);
  const [savedZoom, setSavedZoom] = useState(() => readSavedZoom());
  const activeHash = useRef(null);
  const navigation = useRef(0);
  const [searchedQuery, setSearchedQuery] = useState("");
  const [dates, setDates] = useState({ from: "", to: "" });
  // Only the answer to the latest search is shown.
  const latestSearch = useRef(0);

  useEffect(() => {
    loadNotices().then((loaded) => {
      setNotices(loaded.notices);
      setSearchable(loaded.searchable);
    });
  }, []);

  useEffect(() => {
    if (!notices) return;
    let pending;

    async function restoreNotice() {
      pending?.abort();
      const { signal } = (pending = new AbortController());
      const hash = window.location.hash;
      const previousNavigation = navigation.current;
      const selection = await readNoticeHash(hash, notices, searchable, signal);
      if (
        signal.aborted ||
        hash !== window.location.hash ||
        previousNavigation !== navigation.current
      )
        return;

      if (selection) {
        const nextHash = noticeHash(selection.notice, selection.page);
        if (nextHash !== hash) window.history.replaceState(window.history.state, "", nextHash);
        activeHash.current = nextHash;
      }
      setOpen(selection && { ...selection, navigation: ++navigation.current });
    }

    restoreNotice();
    window.addEventListener("hashchange", restoreNotice);
    return () => {
      pending?.abort();
      window.removeEventListener("hashchange", restoreNotice);
    };
  }, [notices, searchable]);

  function openNotice(notice, page) {
    const hash = noticeHash(notice, page);
    if (hash === window.location.hash && hash === activeHash.current) return;
    if (hash !== window.location.hash) window.history.pushState(null, "", hash);
    activeHash.current = hash;
    setOpen({ notice, page, navigation: ++navigation.current });
  }

  function rememberPage(selection, page) {
    if (selection.navigation !== navigation.current || window.location.hash !== activeHash.current)
      return;
    const hash = noticeHash(selection.notice, page);
    if (hash === activeHash.current) return;
    // Keep the current link shareable without adding a Back entry per page scrolled.
    window.history.replaceState(window.history.state, "", hash);
    activeHash.current = hash;
  }

  function handleZoomChange(scale) {
    const clamped =
      typeof scale === "number" && Number.isFinite(scale) && scale > 0
        ? Math.min(Math.max(scale, MIN_ZOOM), MAX_ZOOM)
        : "fit-width";
    setSavedZoom(clamped);
    saveZoomPreference(clamped);
  }

  async function runSearch(range) {
    const id = ++latestSearch.current;
    if (!query.trim()) {
      setResults(null);
      setSearchError(null);
      return;
    }
    try {
      const found = await searchNotices(query, range);
      if (id !== latestSearch.current) return;
      setResults(found);
      setSearchedQuery(query);
      setSearchError(null);
    } catch (error) {
      if (id !== latestSearch.current) return;
      setResults(null);
      setSearchError(error.message);
    }
  }

  function handleSearch(event) {
    event.preventDefault();
    runSearch(dates);
  }

  function changeDate(name, value) {
    const range = { ...dates, [name]: value };
    setDates(range);
    runSearch(range);
  }

  function clearSearch() {
    latestSearch.current += 1;
    setQuery("");
    setDates({ from: "", to: "" });
    setResults(null);
    setSearchError(null);
    setSearchedQuery("");
  }

  return (
    <div className="demo">
      <aside className="demo-sidebar">
        <h1>Notices</h1>

        {searchable ? (
          <form className="demo-search" onSubmit={handleSearch}>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search inside notices"
              aria-label="Search inside notices"
            />
            <button type="submit">Search</button>
            <div className="demo-dates">
              {["from", "to"].map((name) => (
                <label key={name}>
                  {name === "from" ? "From" : "To"}
                  <input
                    type="date"
                    value={dates[name]}
                    onChange={(event) => changeDate(name, event.target.value)}
                  />
                </label>
              ))}
            </div>
          </form>
        ) : (
          notices && (
            <p className="demo-note">
              Showing the sample notices. Start the backend to search them (see CONTRIBUTING.md).
            </p>
          )
        )}
        {searchError && <p className="demo-error">{searchError}</p>}

        {results ? (
          <>
            <button type="button" className="demo-link" onClick={clearSearch}>
              ← Back to all notices
            </button>
            <p className="demo-meta">
              {results.length} {results.length === 1 ? "match" : "matches"} for &ldquo;
              {searchedQuery}&rdquo;
            </p>
            {results.length === 0 ? (
              <p className="demo-empty">No notices matched that search.</p>
            ) : (
              <ul className="demo-results">
                {results.map((item, idx) => (
                  <li key={`${item.document_id}-${item.page}-${idx}`}>
                    <button
                      type="button"
                      className="demo-result"
                      onClick={() => openNotice(item.document, item.page)}
                    >
                      <span className="demo-result-title">
                        {item.document?.title ?? item.title ?? String(item.document)}
                      </span>
                      <span className="demo-meta">Page {item.page}</span>
                      <span className="demo-snippet">{highlight(item.snippet, searchedQuery)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : notices === null ? (
          <p className="demo-empty">Loading…</p>
        ) : notices.length === 0 ? (
          <p className="demo-empty">No notices yet.</p>
        ) : (
          <ul className="demo-list">
            {notices.map((notice) => (
              <li key={notice.id}>
                <button type="button" className="demo-notice" onClick={() => openNotice(notice, 1)}>
                  <PdfThumbnail url={notice.fileUrl} width={56} />
                  <span className="demo-notice-info">
                    <strong>{notice.title}</strong>
                    <span className="demo-meta">
                      {formatDate(notice.uploadedAt)} · {notice.pageCount} page
                      {notice.pageCount === 1 ? "" : "s"}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>

      <main className="demo-main">
        {open ? (
          <PdfViewer
            key={open.navigation}
            url={open.notice.fileUrl}
            title={open.notice.title}
            fileName={open.notice.title}
            initialPage={open.page}
            initialZoom={savedZoom}
            onPageChange={(page) => rememberPage(open, page)}
            onZoomChange={handleZoomChange}
          />
        ) : (
          <p className="demo-empty">{notices?.length === 0 ? "No notices yet." : "Loading…"}</p>
        )}
      </main>
    </div>
  );
}
