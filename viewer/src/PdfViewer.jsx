import React, { useLayoutEffect, useMemo, useRef, useState } from "react";

import {
  currentPage,
  fitWidth,
  layoutPages,
  PAGE_GAP,
  pagesNear,
  visiblePageRect,
  zoomIn,
  zoomOut,
} from "./layout.js";
import PdfPage from "./PdfPage.jsx";
import Toolbar from "./Toolbar.jsx";
import useDocument from "./useDocument.js";
import useDocumentSearch from "./useDocumentSearch.js";
import useDocumentTitle from "./useDocumentTitle.js";
import useElementSize from "./useElementSize.js";
import usePageSizes from "./usePageSizes.js";

// Used before the viewer has been measured, e.g. in tests.
const FALLBACK_VIEW_WIDTH = 800;
const FALLBACK_VIEW_HEIGHT = 800;
// Below these viewer widths the toolbar drops the zoom percentage and shows
// Download as an icon. The full toolbar needs about 380px, and a title needs
// room on top of that to be readable.
const COMPACT_BELOW = 400;
const COMPACT_WITH_TITLE_BELOW = 520;
const EMPTY_MATCHES = [];

export default function PdfViewer(props) {
  // A new URL starts again from scratch: zoom, page and scroll position.
  return <Viewer key={props.url} {...props} />;
}

function Viewer({
  url,
  title,
  fileName,
  initialPage = 1,
  initialQuery = "",
  onPageChange,
  theme = "auto",
  className,
  style,
}) {
  const { pdf, error } = useDocument(url);
  const pageSizes = usePageSizes(pdf);
  const shownTitle = useDocumentTitle(pdf, title);
  const viewerRef = useRef(null);
  const scrollRef = useRef(null);
  const view = useElementSize(scrollRef);
  // The toolbar adapts to the viewer's width, not the window's: an app may
  // put the viewer in a narrow column on a wide screen.
  const viewer = useElementSize(viewerRef);
  const compact =
    viewer.width > 0 && viewer.width < (shownTitle ? COMPACT_WITH_TITLE_BELOW : COMPACT_BELOW);

  const [scale, setScale] = useState(null);
  const [scroll, setScroll] = useState({ top: 0, left: 0 });
  const [page, setPage] = useState(1);

  const trimmedInitialQuery = typeof initialQuery === "string" ? initialQuery.trim() : "";
  const [searchOpen, setSearchOpen] = useState(Boolean(trimmedInitialQuery));
  const [searchFocusKey, setSearchFocusKey] = useState(0);
  const [searchQuery, setSearchQuery] = useState(trimmedInitialQuery);
  const [matchCursor, setMatchCursor] = useState({ query: "", index: -1 });
  const positionedQueryRef = useRef("");

  const { matches, matchesByPage, searching } = useDocumentSearch(
    pdf,
    searchOpen ? searchQuery : "",
    page,
  );
  // The page to scroll to once the pages are laid out: initialPage when a
  // document opens, and the current page after zooming.
  const pendingPage = useRef(initialPage);

  // Pages fit the viewer's width until the reader picks a zoom level.
  const startScale = pageSizes && view.width > 0 ? fitWidth(pageSizes[0].width, view.width) : 1;
  const activeScale = pageSizes ? (scale ?? startScale) : null;

  const layout = useMemo(
    () => (pageSizes && activeScale ? layoutPages(pageSizes, activeScale) : []),
    [pageSizes, activeScale],
  );
  const viewWidth = view.width || FALLBACK_VIEW_WIDTH;
  const viewHeight = view.height || FALLBACK_VIEW_HEIGHT;
  const nearby = pagesNear(layout, scroll.top, viewHeight);
  const contentWidth = layout.reduce((max, box) => Math.max(max, box.width), viewWidth);
  const viewportRect = {
    left: scroll.left,
    top: scroll.top,
    width: viewWidth,
    height: viewHeight,
  };

  function changePage(number) {
    if (number === page) return;
    setPage(number);
    if (onPageChange) onPageChange(number);
  }

  function scrollToPage(number) {
    const target = Math.min(Math.max(number, 1), layout.length);
    scrollRef.current.scrollTop = layout[target - 1].top - PAGE_GAP;
    changePage(target);
  }

  function handleScroll(event) {
    const { scrollTop: top, scrollLeft: left } = event.currentTarget;
    setScroll({ top, left });
    changePage(currentPage(layout, top, viewHeight));
  }

  function handleZoom(newScale) {
    pendingPage.current = page;
    setScale(newScale);
  }

  const trimmedQuery = searchQuery.trim();
  const preferredPage =
    trimmedInitialQuery && trimmedQuery === trimmedInitialQuery ? initialPage : page;
  const onPreferred = matches.findIndex((m) => m.page >= preferredPage);
  const defaultMatchIndex = onPreferred >= 0 ? onPreferred : 0;
  const rawMatchIndex =
    matchCursor.query === trimmedQuery && matchCursor.index >= 0
      ? matchCursor.index
      : defaultMatchIndex;
  const safeActiveIndex = matches.length > 0 ? Math.min(rawMatchIndex, matches.length - 1) : -1;
  const activeMatch = safeActiveIndex >= 0 ? matches[safeActiveIndex] : null;

  function openSearch() {
    setSearchOpen(true);
    setSearchFocusKey((k) => k + 1);
  }

  function closeSearch() {
    setSearchOpen(false);
    setSearchQuery("");
    setMatchCursor({ query: "", index: -1 });
    positionedQueryRef.current = "";
  }

  function handleSearchQueryChange(value) {
    setSearchQuery(value);
    setMatchCursor({ query: "", index: -1 });
    positionedQueryRef.current = "";
  }

  function jumpToMatch(index) {
    if (matches.length === 0) return;
    const wrapped = ((index % matches.length) + matches.length) % matches.length;
    setMatchCursor({ query: trimmedQuery, index: wrapped });
    const targetMatch = matches[wrapped];
    if (targetMatch && targetMatch.page !== page) {
      scrollToPage(targetMatch.page);
    }
  }

  function handleViewerKeyDown(event) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f" && layout.length > 0) {
      event.preventDefault();
      openSearch();
    }
  }

  useLayoutEffect(() => {
    if (!searchOpen || !trimmedQuery || matches.length === 0 || layout.length === 0) return;
    if (positionedQueryRef.current === trimmedQuery) return;
    positionedQueryRef.current = trimmedQuery;

    const targetPage = matches[defaultMatchIndex].page;
    if (targetPage !== page) {
      const target = Math.min(Math.max(targetPage, 1), layout.length);
      scrollRef.current.scrollTop = layout[target - 1].top - PAGE_GAP;
      scrollRef.current.dispatchEvent(new Event("scroll", { bubbles: true }));
    }
  }, [searchOpen, trimmedQuery, matches, layout, defaultMatchIndex, page]);

  // Only moves the scroll position. The scroll event that follows updates
  // the page number.
  useLayoutEffect(() => {
    if (layout.length === 0 || pendingPage.current === null) return;
    const target = Math.min(Math.max(pendingPage.current, 1), layout.length);
    pendingPage.current = null;
    scrollRef.current.scrollTop = layout[target - 1].top - PAGE_GAP;
  }, [layout]);

  let content;
  if (error) {
    content = (
      <div className="ptk-message" role="alert">
        Couldn&apos;t open this PDF. {error.message}
      </div>
    );
  } else if (layout.length === 0) {
    content = <div className="ptk-message">Loading…</div>;
  } else {
    content = (
      <div className="ptk-pages" style={{ paddingTop: PAGE_GAP }}>
        {layout.map((box, i) => {
          const isVisible = nearby.includes(i + 1);
          const pageLeft = Math.max(0, Math.floor((contentWidth - box.width) / 2));
          const tile = isVisible
            ? visiblePageRect(
                { left: pageLeft, top: box.top, width: box.width, height: box.height },
                viewportRect,
              )
            : null;
          const pageMatches = matchesByPage.get(i + 1) ?? EMPTY_MATCHES;
          const activePageMatchIndex =
            activeMatch && activeMatch.page === i + 1 ? activeMatch.pageMatchIndex : -1;
          return (
            <PdfPage
              key={i + 1}
              pdf={pdf}
              number={i + 1}
              width={box.width}
              height={box.height}
              scale={activeScale}
              visible={isVisible}
              tile={tile}
              matches={pageMatches}
              activePageMatchIndex={activePageMatchIndex}
              style={{ marginBottom: PAGE_GAP }}
            />
          );
        })}
      </div>
    );
  }

  return (
    <div
      ref={viewerRef}
      className={className ? `ptk-viewer ${className}` : "ptk-viewer"}
      data-theme={theme}
      style={style}
      role={shownTitle ? "region" : undefined}
      aria-label={shownTitle || undefined}
      onKeyDown={handleViewerKeyDown}
    >
      <Toolbar
        title={shownTitle}
        compact={compact}
        page={page}
        pageCount={layout.length}
        scale={activeScale}
        downloadUrl={url}
        fileName={fileName}
        searchOpen={searchOpen}
        searchFocusKey={searchFocusKey}
        searchQuery={searchQuery}
        matchCount={matches.length}
        activeMatch={safeActiveIndex >= 0 ? safeActiveIndex + 1 : 0}
        searching={searching}
        onPrevious={() => scrollToPage(page - 1)}
        onNext={() => scrollToPage(page + 1)}
        onZoomIn={() => handleZoom(zoomIn(activeScale))}
        onZoomOut={() => handleZoom(zoomOut(activeScale))}
        onOpenSearch={openSearch}
        onCloseSearch={closeSearch}
        onSearchQueryChange={handleSearchQueryChange}
        onNextMatch={() => jumpToMatch(safeActiveIndex + 1)}
        onPreviousMatch={() => jumpToMatch(safeActiveIndex - 1)}
      />
      <div className="ptk-scroll" ref={scrollRef} onScroll={handleScroll}>
        {content}
      </div>
    </div>
  );
}
