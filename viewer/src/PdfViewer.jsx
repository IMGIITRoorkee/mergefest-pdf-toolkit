import React, { useLayoutEffect, useMemo, useRef, useState } from "react";

import {
  currentPage,
  fitWidth,
  layoutPages,
  PAGE_GAP,
  pagesNear,
  zoomIn,
  zoomOut,
} from "./layout.js";
import PdfPage from "./PdfPage.jsx";
import Toolbar from "./Toolbar.jsx";
import useDocument from "./useDocument.js";
import useElementSize from "./useElementSize.js";
import usePageSizes from "./usePageSizes.js";

// Used before the viewer has been measured, e.g. in tests.
const FALLBACK_VIEW_HEIGHT = 800;
const PAGE_STYLE = { marginBottom: PAGE_GAP };

export default function PdfViewer(props) {
  // A new URL starts again from scratch: zoom, page and scroll position.
  return <Viewer key={props.url} {...props} />;
}

function Viewer({ url, initialPage = 1, onPageChange, className, style }) {
  const { pdf, error } = useDocument(url);
  const { pageSizes, sizesExact } = usePageSizes(pdf);
  const scrollRef = useRef(null);
  const view = useElementSize(scrollRef);

  const [scale, setScale] = useState(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [page, setPage] = useState(1);
  // The page to scroll to once the pages are laid out: initialPage when a
  // document opens, and the current page after zooming.
  const pendingPage = useRef(initialPage);
  const programmaticScrollTop = useRef(null);

  // Pages fit the viewer's width until the reader picks a zoom level.
  const startScale = pageSizes && view.width > 0 ? fitWidth(pageSizes[0].width, view.width) : 1;
  const activeScale = pageSizes ? (scale ?? startScale) : null;

  const layout = useMemo(
    () => (pageSizes && activeScale ? layoutPages(pageSizes, activeScale) : []),
    [pageSizes, activeScale],
  );
  const viewHeight = view.height || FALLBACK_VIEW_HEIGHT;
  const nearby = useMemo(
    () => new Set(pagesNear(layout, scrollTop, viewHeight)),
    [layout, scrollTop, viewHeight],
  );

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
    const top = event.currentTarget.scrollTop;
    if (
      programmaticScrollTop.current !== null &&
      Math.abs(top - programmaticScrollTop.current) <= 1
    ) {
      programmaticScrollTop.current = null;
    } else {
      pendingPage.current = null;
      programmaticScrollTop.current = null;
    }
    setScrollTop(top);
    changePage(currentPage(layout, top, viewHeight));
  }

  function handleZoom(newScale) {
    pendingPage.current = page;
    setScale(newScale);
  }

  // Only moves the scroll position. The scroll event that follows updates
  // the page number.
  useLayoutEffect(() => {
    if (layout.length === 0 || pendingPage.current === null) return;
    const target = Math.min(Math.max(pendingPage.current, 1), layout.length);
    if (sizesExact) {
      pendingPage.current = null;
    }
    const nextTop = layout[target - 1].top - PAGE_GAP;
    programmaticScrollTop.current = nextTop;
    scrollRef.current.scrollTop = nextTop;
    setScrollTop(nextTop);
    setPage(target);
  }, [layout, sizesExact]);

  let content;
  if (error) {
    content = (
      <div className="ptk-message" role="alert">
        Couldn't open this PDF. {error.message}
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
            visible={nearby.has(i + 1)}
            style={PAGE_STYLE}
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
      <div className="ptk-scroll" ref={scrollRef} onScroll={handleScroll}>
        {content}
      </div>
    </div>
  );
}
