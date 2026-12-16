import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";

import {
  captureAnchor,
  currentPage,
  fitWidth,
  layoutPages,
  PAGE_GAP,
  pagesNear,
  restoreAnchor,
  zoomIn,
  zoomOut,
  zoomStep,
} from "./layout.js";
import PdfPage from "./PdfPage.jsx";
import Toolbar from "./Toolbar.jsx";
import useDocument from "./useDocument.js";
import useElementSize from "./useElementSize.js";
import usePageSizes from "./usePageSizes.js";

const FALLBACK_VIEW_HEIGHT = 800;

export default function PdfViewer(props) {
  // A new URL starts again from scratch: zoom, page and scroll position.
  return <Viewer key={props.url} {...props} />;
}

// Read back what the browser actually accepted, including pixel rounding.
function readScroll(el) {
  return { scrollTop: el.scrollTop, scrollLeft: el.scrollLeft };
}

function Viewer({ url, initialPage = 1, onPageChange, className, style }) {
  const { pdf, error } = useDocument(url);
  const pageSizes = usePageSizes(pdf);
  const scrollRef = useRef(null);
  const view = useElementSize(scrollRef);
  const [zoom, setZoom] = useState(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [page, setPage] = useState(1);
  const pageRef = useRef(1);
  const firstPage = useRef(initialPage);
  const committed = useRef(null);

  const startScale =
    pageSizes?.length && view.width > 0 ? fitWidth(pageSizes[0].width, view.width) : 1;
  const activeScale = pageSizes?.length ? (zoom?.scale ?? startScale) : null;
  const layout = useMemo(
    () => (pageSizes && activeScale ? layoutPages(pageSizes, activeScale) : []),
    [pageSizes, activeScale],
  );
  const viewHeight = view.height || FALLBACK_VIEW_HEIGHT;
  const nearby = pagesNear(layout, scrollTop, viewHeight);

  const changePage = useCallback(
    (number, notify = true) => {
      if (pageRef.current === number) return;
      pageRef.current = number;
      setPage(number);
      if (notify) onPageChange?.(number);
    },
    [onPageChange],
  );

  function scrollToPage(number) {
    const el = scrollRef.current;
    if (!el || !layout.length) return;
    const target = Math.min(Math.max(number, 1), layout.length);
    el.scrollTop = layout[target - 1].top - PAGE_GAP;
    if (committed.current) {
      Object.assign(committed.current, readScroll(el), { anchor: null });
    }
    setScrollTop(el.scrollTop);
    changePage(target);
  }

  function recordScroll(el) {
    const previous = committed.current;
    if (!previous) return;
    // Resizing can clamp scroll offsets before ResizeObserver delivers the new size.
    if (el.clientWidth !== previous.width || el.clientHeight !== previous.height) return;
    const { scrollTop: top, scrollLeft: left } = el;
    // Programmatic moves were recorded synchronously. Ignore their queued events.
    if (top === previous.scrollTop && left === previous.scrollLeft) return;
    const movedVertically = top !== previous.scrollTop;
    previous.scrollTop = top;
    previous.scrollLeft = left;
    previous.anchor = null;
    if (movedVertically) {
      setScrollTop(top);
      changePage(currentPage(layout, top, viewHeight));
    }
  }

  function handleZoom(next) {
    if (!activeScale || next === activeScale) return;
    // A wheel or touch scroll may already have moved the DOM while its
    // scroll event is still queued. Read it before React changes the layout.
    if (scrollRef.current) recordScroll(scrollRef.current);
    const origin = zoom?.origin ?? activeScale;
    setZoom({ origin, scale: zoomStep(activeScale, next, origin) });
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
    if (!previous || !previous.width || !previous.height) {
      const target = Math.min(Math.max(firstPage.current, 1), layout.length);
      el.scrollTop = layout[target - 1].top - PAGE_GAP;
      changePage(target);
    } else {
      // Keep the unrounded anchor across consecutive layout changes. Only a
      // reader scroll or explicit navigation starts a new reading position.
      anchor = previous.anchor ?? captureAnchor(previous.layout, previous);
      const target = restoreAnchor(layout, anchor, view);
      el.scrollTop = target.scrollTop;
      el.scrollLeft = target.scrollLeft;
      // The toolbar uses a one-third line, which may move across a page edge
      // even when the centre stays fixed. Relayout is not a navigation event.
      changePage(currentPage(layout, el.scrollTop, viewHeight), false);
    }
    committed.current = { layout, width, height, ...readScroll(el), anchor };
    setScrollTop(el.scrollTop);
  }, [layout, view, viewHeight, changePage]);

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
        {layout.map((box, i) => (
          <PdfPage
            key={i + 1}
            pdf={pdf}
            number={i + 1}
            width={box.width}
            height={box.height}
            scale={activeScale}
            visible={nearby.includes(i + 1)}
            style={{ marginBottom: PAGE_GAP }}
          />
        ))}
      </div>
    );
  }

  return (
    <div className={className ? `ptk-viewer ${className}` : "ptk-viewer"} style={style}>
      <Toolbar
        page={page}
        pageCount={layout.length}
        scale={activeScale}
        downloadUrl={url}
        onPrevious={() => scrollToPage(page - 1)}
        onNext={() => scrollToPage(page + 1)}
        onZoomIn={() => handleZoom(zoomIn(activeScale))}
        onZoomOut={() => handleZoom(zoomOut(activeScale))}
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
