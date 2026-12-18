import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import {
  captureAnchor,
  contentSize,
  currentPage,
  fitPage,
  fitWidth,
  layoutPages,
  PAGE_GAP,
  pagesNear,
  restoreAnchor,
  visiblePageRect,
  zoomIn,
  zoomOut,
  zoomStep,
} from "./layout.js";
import PdfPage from "./PdfPage.jsx";
import Toolbar from "./Toolbar.jsx";
import useDocument, { isMissingWorkerError, MISSING_WORKER_MESSAGE } from "./useDocument.js";
import useDocumentTitle from "./useDocumentTitle.js";
import useElementSize from "./useElementSize.js";
import usePageSizes from "./usePageSizes.js";

const FALLBACK_VIEW_WIDTH = 800;
const FALLBACK_VIEW_HEIGHT = 800;
const COMPACT_BELOW = 400;
const COMPACT_WITH_TITLE_BELOW = 520;

export default function PdfViewer(props) {
  return <Viewer key={props.url} {...props} />;
}

function readScroll(el) {
  return { scrollTop: el.scrollTop, scrollLeft: el.scrollLeft };
}

function Viewer({
  url,
  title,
  fileName,
  initialPage = 1,
  focusPage = null,
  highlights = [],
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
  const viewer = useElementSize(viewerRef);

  const compact =
    viewer.width > 0 && viewer.width < (shownTitle ? COMPACT_WITH_TITLE_BELOW : COMPACT_BELOW);

  const [zoom, setZoom] = useState(null);
  const [scroll, setScroll] = useState({ scrollTop: 0, scrollLeft: 0 });
  const [page, setPage] = useState(1);
  const pageRef = useRef(1);
  const firstPage = useRef(initialPage);
  const alignInitialPage = useRef(initialPage > 1);
  const committed = useRef(null);
  const pendingFitPageRef = useRef(null);

  const [fullscreen, setFullscreen] = useState(false);
  const canFullscreen = typeof document !== "undefined" && Boolean(document.fullscreenEnabled);

  useEffect(() => {
    function handleFullscreenChange() {
      setFullscreen(document.fullscreenElement === viewerRef.current);
    }

    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);

  function toggleFullscreen() {
    if (!viewerRef.current) return;

    if (document.fullscreenElement === viewerRef.current) {
      if (document.exitFullscreen) document.exitFullscreen();
    } else if (viewerRef.current.requestFullscreen) {
      viewerRef.current.requestFullscreen();
    }
  }

  const startScale =
    pageSizes?.length && view.width > 0 ? fitWidth(pageSizes[0].width, view.width) : 1;

  const activeScale = pageSizes?.length ? (zoom?.scale ?? startScale) : null;

  const layout = useMemo(
    () => (pageSizes && activeScale ? layoutPages(pageSizes, activeScale) : []),
    [pageSizes, activeScale],
  );

  const viewWidth = view.width || FALLBACK_VIEW_WIDTH;
  const viewHeight = view.height || FALLBACK_VIEW_HEIGHT;
  const nearby = pagesNear(layout, scroll.scrollTop, viewHeight);
  const { width: contentWidth } = contentSize(layout, viewWidth);

  const viewportRect = {
    left: scroll.scrollLeft,
    top: scroll.scrollTop,
    width: viewWidth,
    height: viewHeight,
  };

  const changePage = useCallback(
    (number) => {
      if (pageRef.current === number) return;
      pageRef.current = number;
      setPage(number);
      onPageChange?.(number);
    },
    [onPageChange],
  );

  function scrollToPage(number) {
    alignInitialPage.current = false;

    const el = scrollRef.current;
    if (!el || !layout.length) return;

    const target = Math.min(Math.max(number, 1), layout.length);
    el.scrollTop = layout[target - 1].top - PAGE_GAP;

    if (committed.current) {
      Object.assign(committed.current, readScroll(el), { anchor: null });
    }

    setScroll(readScroll(el));
    changePage(target);
  }

  // Navigate to internal PDF destinations and named actions.
  async function navigateDestination(dest, action) {
    const el = scrollRef.current;
    if (!el || !pdf || !layout.length) return;

    const actionPages = {
      NextPage: pageRef.current + 1,
      PrevPage: pageRef.current - 1,
      FirstPage: 1,
      LastPage: layout.length,
    };

    if (action && actionPages[action] !== undefined) {
      scrollToPage(actionPages[action]);
      return;
    }

    try {
      const explicitDest = typeof dest === "string" ? await pdf.getDestination(dest) : dest;

      if (!Array.isArray(explicitDest) || !explicitDest.length) return;

      const pageIndex =
        typeof explicitDest[0] === "number"
          ? explicitDest[0]
          : await pdf.getPageIndex(explicitDest[0]);

      const box = layout[pageIndex];
      if (!box) return;

      const pageNumber = pageIndex + 1;
      const pdfPage = await pdf.getPage(pageNumber);
      const viewport = pdfPage.getViewport({ scale: activeScale });
      const destination = explicitDest[1];
      const mode = destination?.name;

      let x = 0;
      let y = pdfPage.view?.[3] ?? 0;

      if (mode === "XYZ") {
        x = explicitDest[2] ?? 0;
        y = explicitDest[3] ?? y;
      } else if (mode === "FitH" || mode === "FitBH") {
        y = explicitDest[2] ?? y;
      } else if (mode === "FitV" || mode === "FitBV") {
        x = explicitDest[2] ?? 0;
      } else if (mode === "FitR") {
        const rect = viewport.convertToViewportRectangle(explicitDest.slice(2, 6));
        x = Math.min(rect[0], rect[2]);
        y = Math.min(rect[1], rect[3]);

        const pageLeft = Math.max(0, Math.floor((contentWidth - box.width) / 2));

        el.scrollLeft = Math.max(0, pageLeft + x);
        el.scrollTop = Math.max(0, box.top + y - PAGE_GAP);

        if (committed.current) {
          Object.assign(committed.current, readScroll(el), { anchor: null });
        }

        setScroll(readScroll(el));
        changePage(pageNumber);
        return;
      }

      const point = viewport.convertToViewportPoint(x, y);
      const pageLeft = Math.max(0, Math.floor((contentWidth - box.width) / 2));

      el.scrollTop = Math.max(0, box.top + point[1] - PAGE_GAP);
      el.scrollLeft = Math.max(0, pageLeft + point[0]);

      if (committed.current) {
        Object.assign(committed.current, readScroll(el), { anchor: null });
      }

      setScroll(readScroll(el));
      changePage(pageNumber);
    } catch {
      // Ignore unsupported or invalid destinations.
    }
  }

  function recordScroll(el) {
    const previous = committed.current;
    if (!previous) return;

    // Ignore scroll events caused by resizing.
    if (el.clientWidth !== previous.width || el.clientHeight !== previous.height) return;

    const { scrollTop: top, scrollLeft: left } = el;

    // Ignore already-recorded programmatic movements.
    if (top === previous.scrollTop && left === previous.scrollLeft) return;

    alignInitialPage.current = false;

    const movedVertically = top !== previous.scrollTop;
    previous.scrollTop = top;
    previous.scrollLeft = left;
    previous.anchor = null;

    setScroll({ scrollTop: top, scrollLeft: left });

    if (movedVertically) changePage(currentPage(layout, top, viewHeight));
  }

  function handleZoom(next) {
    if (!activeScale || next === activeScale) return;

    if (scrollRef.current) recordScroll(scrollRef.current);

    const origin = zoom?.origin ?? activeScale;
    setZoom({ origin, scale: zoomStep(activeScale, next, origin) });
  }

  function handleFitPage() {
    const el = scrollRef.current;
    if (!el || !pageSizes?.length || !activeScale) return;

    recordScroll(el);
    const targetPage = currentPage(layout, el.scrollTop, viewHeight);
    const size = pageSizes[targetPage - 1];
    if (!size) return;

    const scale = fitPage(size.width, size.height, viewWidth, viewHeight);
    if (scale === activeScale) {
      scrollToPage(targetPage);
      return;
    }

    pendingFitPageRef.current = targetPage;
    const origin = zoom?.origin ?? activeScale;
    setZoom({ origin, scale });
  }

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !layout.length) return;

    const { width, height } = view;
    const previous = committed.current;

    // Keep the last valid geometry while the viewer is hidden.
    if (previous && (!width || !height) && previous.width && previous.height) return;

    if (previous?.layout === layout && previous.width === width && previous.height === height)
      return;

    let anchor = null;
    const pendingFitPage = pendingFitPageRef.current;

    if (pendingFitPage) {
      const target = Math.min(Math.max(pendingFitPage, 1), layout.length);
      el.scrollTop = layout[target - 1].top - PAGE_GAP;
      changePage(target);
      pendingFitPageRef.current = null;
    } else if (!previous || !previous.width || !previous.height || alignInitialPage.current) {
      const target = Math.min(Math.max(firstPage.current, 1), layout.length);
      el.scrollTop = layout[target - 1].top - PAGE_GAP;
      changePage(target);
    } else {
      anchor = previous.anchor ?? captureAnchor(previous.layout, previous);
      const target = restoreAnchor(layout, anchor, view);
      el.scrollTop = target.scrollTop;
      el.scrollLeft = target.scrollLeft;
    }

    committed.current = { layout, width, height, ...readScroll(el), anchor };
    setScroll(readScroll(el));
  }, [layout, view, changePage]);

  const lastFocusPageRef = useRef(null);

  useLayoutEffect(() => {
    if (!focusPage || layout.length === 0) return;
    if (lastFocusPageRef.current === focusPage) return;

    lastFocusPageRef.current = focusPage;

    const target = Math.min(Math.max(focusPage, 1), layout.length);
    const el = scrollRef.current;

    if (el) {
      el.scrollTop = layout[target - 1].top - PAGE_GAP;

      if (committed.current) {
        Object.assign(committed.current, readScroll(el), { anchor: null });
      }

      setScroll(readScroll(el));
    }
  }, [focusPage, layout]);

  let content;

  if (error) {
    content = (
      <div className="ptk-message" role="alert">
        {isMissingWorkerError(error)
          ? MISSING_WORKER_MESSAGE
          : `Couldn't open this PDF. ${error.message}`}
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
              highlights={highlights.filter((h) => h.page === i + 1)}
              style={{ marginBottom: PAGE_GAP }}
              onNavigate={navigateDestination}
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
    >
      <Toolbar
        title={shownTitle}
        compact={compact}
        page={page}
        pageCount={layout.length}
        scale={activeScale}
        downloadUrl={url}
        fullscreen={fullscreen}
        canFullscreen={canFullscreen}
        fileName={fileName}
        onPrevious={() => scrollToPage(page - 1)}
        onNext={() => scrollToPage(page + 1)}
        onZoomIn={() => handleZoom(zoomIn(activeScale))}
        onZoomOut={() => handleZoom(zoomOut(activeScale))}
        onFitPage={handleFitPage}
        onToggleFullscreen={toggleFullscreen}
      />

      <div
        className="ptk-scroll"
        ref={scrollRef}
        onScroll={(event) => recordScroll(event.currentTarget)}
        style={{ overflowAnchor: "none" }}
      >
        {content}
      </div>
    </div>
  );
}
