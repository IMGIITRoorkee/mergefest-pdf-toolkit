import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import {
  captureAnchor,
  contentSize,
  currentPage,
  fitWidth,
  layoutPages,
  PAGE_GAP,
  pagesNear,
  pinchMetrics,
  pinchScale,
  restoreAnchor,
  visiblePageRect,
  wheelZoomScale,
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

// Used before the viewer has been measured, e.g. in tests.
const FALLBACK_VIEW_WIDTH = 800;
const FALLBACK_VIEW_HEIGHT = 800;
// Below these viewer widths the toolbar drops the zoom percentage and shows
// Download as an icon. The full toolbar needs about 380px, and a title needs
// room on top of that to be readable.
const COMPACT_BELOW = 400;
const COMPACT_WITH_TITLE_BELOW = 520;

export default function PdfViewer(props) {
  // A new URL starts again from scratch: zoom, page and scroll position.
  return <Viewer key={props.url} {...props} />;
}

// Read back what the browser actually accepted, including pixel rounding.
function readScroll(el) {
  return { scrollTop: el.scrollTop, scrollLeft: el.scrollLeft };
}

function Viewer({
  url,
  title,
  fileName,
  initialPage = 1,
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

  const [zoom, setZoom] = useState(null);
  const [scroll, setScroll] = useState({ scrollTop: 0, scrollLeft: 0 });
  const [page, setPage] = useState(1);
  const [pinchPreview, setPinchPreview] = useState(null);
  const pageRef = useRef(1);
  const firstPage = useRef(initialPage);
  const committed = useRef(null);
  const touchPoints = useRef(new Map());
  const pinchSession = useRef(null);
  const hasNativeTouch = useRef(false);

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
  const displayScale = pinchPreview ? pinchPreview.scale : activeScale;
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
    const el = scrollRef.current;
    if (!el || !layout.length) return;
    const target = Math.min(Math.max(number, 1), layout.length);
    el.scrollTop = layout[target - 1].top - PAGE_GAP;
    if (committed.current) {
      Object.assign(committed.current, readScroll(el), { anchor: null, focus: null });
    }
    setScroll(readScroll(el));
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
    previous.focus = null;
    setScroll({ scrollTop: top, scrollLeft: left });
    if (movedVertically) changePage(currentPage(layout, top, viewHeight));
  }

  const applyZoomAt = useCallback(
    (next, focus = null, stepToOrigin = false) => {
      if (!activeScale) return;
      // A wheel or touch scroll may already have moved the DOM while its
      // scroll event is still queued. Read it before React changes the layout.
      if (scrollRef.current) recordScroll(scrollRef.current);
      const origin = zoom?.origin ?? activeScale;
      const targetScale = stepToOrigin ? zoomStep(activeScale, next, origin) : next;
      if (Math.abs(targetScale - activeScale) < 1e-4) return;
      const previous = committed.current;
      if (previous && previous.layout.length) {
        const sameFocus =
          focus && previous.focus && previous.focus.x === focus.x && previous.focus.y === focus.y;
        if (!sameFocus) {
          previous.anchor = captureAnchor(
            previous.layout,
            focus ? { ...previous, focusX: focus.x, focusY: focus.y } : previous,
          );
          previous.focus = focus;
        }
      }
      setZoom({ origin, scale: targetScale });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeScale, zoom, layout, viewHeight, changePage],
  );

  function handleZoom(next) {
    applyZoomAt(next, null, true);
  }

  function cancelPinchSession() {
    if (!pinchSession.current) return;
    pinchSession.current = null;
    setPinchPreview(null);
  }

  function commitPinchSession() {
    const session = pinchSession.current;
    if (!session) return;
    pinchSession.current = null;
    setPinchPreview(null);
    applyZoomAt(session.previewScale, { x: session.currentCenterX, y: session.currentCenterY });
  }

  function handlePointerDown(event) {
    if (event.pointerType !== "touch" || hasNativeTouch.current) return;
    const scroller = scrollRef.current;
    if (!scroller) return;

    touchPoints.current.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (touchPoints.current.size > 2) {
      cancelPinchSession();
      return;
    }

    if (touchPoints.current.size === 2 && activeScale) {
      const [p1, p2] = Array.from(touchPoints.current.values());
      const { distance, center } = pinchMetrics(p1, p2);
      if (distance <= 0) return;

      const rect = scroller.getBoundingClientRect();
      const startCenterX = center.x - rect.left;
      const startCenterY = center.y - rect.top;

      pinchSession.current = {
        startScale: activeScale,
        previewScale: activeScale,
        startDistance: distance,
        startCenterX,
        startCenterY,
        currentCenterX: startCenterX,
        currentCenterY: startCenterY,
        startScrollLeft: scroller.scrollLeft,
        startScrollTop: scroller.scrollTop,
      };
      setPinchPreview({
        scale: activeScale,
        ratio: 1,
        translateX: 0,
        translateY: 0,
      });
    }
  }

  function handlePointerMove(event) {
    if (event.pointerType !== "touch" || hasNativeTouch.current) return;
    if (!touchPoints.current.has(event.pointerId)) return;

    touchPoints.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const session = pinchSession.current;
    if (!session || touchPoints.current.size !== 2) return;

    event.preventDefault();
    const scroller = scrollRef.current;
    if (!scroller) return;

    const [p1, p2] = Array.from(touchPoints.current.values());
    const { distance, center } = pinchMetrics(p1, p2);
    const rect = scroller.getBoundingClientRect();
    const currentCenterX = center.x - rect.left;
    const currentCenterY = center.y - rect.top;
    const nextScale = pinchScale(session.startScale, session.startDistance, distance);
    const ratio = nextScale / session.startScale;

    session.previewScale = nextScale;
    session.currentCenterX = currentCenterX;
    session.currentCenterY = currentCenterY;

    const docAnchorX = session.startScrollLeft + session.startCenterX;
    const docAnchorY = session.startScrollTop + session.startCenterY;
    const translateX = session.startScrollLeft + currentCenterX - docAnchorX * ratio;
    const translateY = session.startScrollTop + currentCenterY - docAnchorY * ratio;

    setPinchPreview({
      scale: nextScale,
      ratio,
      translateX,
      translateY,
    });
  }

  function handlePointerEnd(event) {
    if (event.pointerType !== "touch" || hasNativeTouch.current) return;
    touchPoints.current.delete(event.pointerId);

    if (!pinchSession.current) return;

    if (touchPoints.current.size > 1) {
      cancelPinchSession();
    } else {
      commitPinchSession();
    }
  }

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return undefined;

    function onWheel(event) {
      if (!event.ctrlKey && !event.metaKey) return;
      if (!activeScale) return;
      event.preventDefault();
      if (pinchSession.current) cancelPinchSession();
      const nextScale = wheelZoomScale(activeScale, event.deltaY);
      const rect = scroller.getBoundingClientRect();
      applyZoomAt(nextScale, { x: event.clientX - rect.left, y: event.clientY - rect.top });
    }

    function onTouchMove(event) {
      if (event.touches.length >= 2) event.preventDefault();
    }

    function onGesture(event) {
      event.preventDefault();
    }

    function onWindowBlur() {
      touchPoints.current.clear();
      cancelPinchSession();
    }

    scroller.addEventListener("wheel", onWheel, { passive: false });
    scroller.addEventListener("touchmove", onTouchMove, { passive: false });
    scroller.addEventListener("gesturestart", onGesture, { passive: false });
    scroller.addEventListener("gesturechange", onGesture, { passive: false });
    window.addEventListener("blur", onWindowBlur);
    return () => {
      scroller.removeEventListener("wheel", onWheel);
      scroller.removeEventListener("touchmove", onTouchMove);
      scroller.removeEventListener("gesturestart", onGesture);
      scroller.removeEventListener("gesturechange", onGesture);
      window.removeEventListener("blur", onWindowBlur);
    };
  }, [activeScale, applyZoomAt]);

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
    }
    committed.current = {
      layout,
      width,
      height,
      ...readScroll(el),
      anchor,
      focus: previous?.focus ?? null,
    };
    setScroll(readScroll(el));
  }, [layout, view, changePage]);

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
      <div
        className="ptk-pages"
        style={{
          paddingTop: PAGE_GAP,
          ...(pinchPreview
            ? {
                transformOrigin: "0 0",
                transform: `translate3d(${pinchPreview.translateX}px, ${pinchPreview.translateY}px, 0) scale(${pinchPreview.ratio})`,
                willChange: "transform",
              }
            : null),
        }}
      >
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
    >
      <Toolbar
        title={shownTitle}
        compact={compact}
        page={page}
        pageCount={layout.length}
        scale={displayScale}
        downloadUrl={url}
        fullscreen={fullscreen}
        canFullscreen={canFullscreen}
        fileName={fileName}
        onPrevious={() => scrollToPage(page - 1)}
        onNext={() => scrollToPage(page + 1)}
        onZoomIn={() => handleZoom(zoomIn(displayScale))}
        onZoomOut={() => handleZoom(zoomOut(displayScale))}
        onToggleFullscreen={toggleFullscreen}
      />
      <div
        className={pinchPreview ? "ptk-scroll ptk-scroll-pinching" : "ptk-scroll"}
        ref={scrollRef}
        onScroll={(event) => recordScroll(event.currentTarget)}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        style={{ overflowAnchor: "none" }}
      >
        {content}
      </div>
    </div>
  );
}
