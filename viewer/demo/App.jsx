import React, { useEffect, useState } from "react";

import { PdfCompare, PdfThumbnail, PdfViewer } from "../src/index.js";
import { loadNotices, searchNotices } from "./notices.js";

function formatDate(value) {
  return new Date(value).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export default function App() {
  const [notices, setNotices] = useState(null);
  const [comparePairs, setComparePairs] = useState([]);
  const [searchable, setSearchable] = useState(false);
  const [open, setOpen] = useState(null);
  const [compare, setCompare] = useState(null);
  const [pickOld, setPickOld] = useState("");
  const [pickNew, setPickNew] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState(null);
  const [searchError, setSearchError] = useState(null);

  useEffect(() => {
    loadNotices().then((loaded) => {
      setNotices(loaded.notices);
      setSearchable(loaded.searchable);
      if (loaded.notices.length > 0) {
        setOpen({ notice: loaded.notices[0], page: 1 });
      }
    });
    fetch("/compare/manifest.json")
      .then((res) => (res.ok ? res.json() : []))
      .then((pairs) => setComparePairs(pairs))
      .catch(() => {});
  }, []);

  async function handleSearch(event) {
    event.preventDefault();
    if (!query.trim()) {
      setResults(null);
      return;
    }
    try {
      setResults(await searchNotices(query));
      setSearchError(null);
    } catch (error) {
      setSearchError(error.message);
    }
  }

  function clearSearch() {
    setQuery("");
    setResults(null);
    setSearchError(null);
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
              ← All notices
            </button>
            <p className="demo-note">
              {results.length === 0
                ? `Nothing found for "${query}".`
                : `${results.length} page${results.length === 1 ? "" : "s"} found`}
            </p>
            <ul className="demo-list">
              {results.map((result) => (
                <li key={`${result.document.id}-${result.page}`}>
                  <button
                    type="button"
                    className="demo-result"
                    onClick={() => setOpen({ notice: result.document, page: result.page })}
                  >
                    <strong>{result.document.title}</strong>
                    <span className="demo-meta">Page {result.page}</span>
                    <span className="demo-snippet">{result.snippet}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <ul className="demo-list">
            {notices === null && <li className="demo-note">Loading…</li>}
            {notices &&
              notices.map((notice) => (
                <li key={notice.id}>
                  <button
                    type="button"
                    className={
                      open && open.notice.id === notice.id ? "demo-notice selected" : "demo-notice"
                    }
                    onClick={() => {
                      setCompare(null);
                      setOpen({ notice, page: 1 });
                    }}
                  >
                    <PdfThumbnail url={notice.fileUrl} width={56} />
                    <span>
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

        {comparePairs.length > 0 && (
          <>
            <h2 style={{ fontSize: 15, margin: "18px 0 8px" }}>Compare versions</h2>
            <ul className="demo-list">
              {comparePairs.map((pair) => (
                <li key={pair.id}>
                  <button
                    type="button"
                    className={
                      compare && compare.id === pair.id ? "demo-notice selected" : "demo-notice"
                    }
                    onClick={() => setCompare(pair)}
                  >
                    <span>
                      <strong>{pair.label}</strong>
                      <span className="demo-meta">
                        {pair.expectedChanges} expected change
                        {pair.expectedChanges === 1 ? "" : "s"}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}

        {notices && notices.length >= 2 && (
          <div style={{ marginTop: 16 }}>
            <h2 style={{ fontSize: 15, margin: "0 0 8px" }}>Compare any two</h2>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <select
                aria-label="Old notice"
                value={pickOld}
                onChange={(e) => setPickOld(e.target.value)}
              >
                <option value="">Select old notice…</option>
                {notices.map((n) => (
                  <option key={n.id} value={n.fileUrl}>
                    {n.title}
                  </option>
                ))}
              </select>
              <select
                aria-label="New notice"
                value={pickNew}
                onChange={(e) => setPickNew(e.target.value)}
              >
                <option value="">Select new notice…</option>
                {notices.map((n) => (
                  <option key={n.id} value={n.fileUrl}>
                    {n.title}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!pickOld || !pickNew}
                onClick={() =>
                  setCompare({
                    id: `custom-${pickOld}-${pickNew}`,
                    label: "Custom comparison",
                    oldFile: pickOld.replace(/^\/+/, ""),
                    newFile: pickNew.replace(/^\/+/, ""),
                  })
                }
              >
                Compare
              </button>
            </div>
          </div>
        )}
      </aside>

      <main className="demo-main">
        {compare ? (
          <PdfCompare
            key={compare.id}
            oldUrl={`/${compare.oldFile}`}
            newUrl={`/${compare.newFile}`}
            oldTitle={`${compare.label} — Old`}
            newTitle={`${compare.label} — New`}
          />
        ) : open ? (
          <PdfViewer
            key={`${open.notice.id}-${open.page}`}
            url={open.notice.fileUrl}
            title={open.notice.title}
            fileName={open.notice.title}
            initialPage={open.page}
          />
        ) : (
          <p className="demo-empty">{notices ? "No notices yet." : ""}</p>
        )}
      </main>
    </div>
  );
}
