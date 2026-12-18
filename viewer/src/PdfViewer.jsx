import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import {
  captureAnchor,
  contentSize,
  currentPage,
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
import useForm from "./useForm.js";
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
  fillable = false,
}) {
  const canFill = Boolean(fillable);
  const { pdf, error } = useDocument(url, canFill);
  const { form, error: formError } = useForm(pdf, canFill);
  // An XFA-only form has no fields PDF.js can fill in, so it's shown as it is.
  const fillableForm = form && !form.xfaOnly ? form : undefined;
  const formPending = canFill && pdf && !form && !formError;
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState(null);
  const mounted = useRef(false);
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
  const pageRef = useRef(1);
  const firstPage = useRef(initialPage);
  const committed = useRef(null);

  const [fullscreen, setFullscreen] = useState(false);
  const canFullscreen = typeof document !== "undefined" && Boolean(document.fullscreenEnabled);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function saveCopy(fileName, confirmed = false) {
    if (fillableForm.signed && !confirmed) {
      setSaveNotice({ signed: true, fileName });
      return;
    }
    setSaveNotice(null);
    setSaving(true);
    try {
      await fillableForm.download({ fileName, url });
    } catch (saveError) {
      if (saveError.name !== "FormSaveError") console.error(saveError);
      if (mounted.current) {
        setSaveNotice({
          error:
            saveError.name === "FormSaveError"
              ? saveError.message
              : "Something went wrong while writing it.",
        });
      }
    } finally {
      if (mounted.current) setSaving(false);
    }
  }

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
    setScroll({ scrollTop: top, scrollLeft: left });
    if (movedVertically) changePage(currentPage(layout, top, viewHeight));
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
    }
    committed.current = { layout, width, height, ...readScroll(el), anchor };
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
  } else if (layout.length === 0 || formPending) {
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
              style={{ marginBottom: PAGE_GAP }}
              form={fillableForm}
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
        onDownload={fillableForm ? (fileName) => saveCopy(fileName) : undefined}
        saving={saving}
        fullscreen={fullscreen}
        canFullscreen={canFullscreen}
        fileName={fileName}
        onPrevious={() => scrollToPage(page - 1)}
        onNext={() => scrollToPage(page + 1)}
        onZoomIn={() => handleZoom(zoomIn(activeScale))}
        onZoomOut={() => handleZoom(zoomOut(activeScale))}
        onToggleFullscreen={toggleFullscreen}
      />
      {form?.xfaOnly && (
        <div className="ptk-notice" role="status">
          This form was made with XFA, which can&apos;t be filled in here. Download it and open it
          in Adobe Acrobat Reader.
        </div>
      )}
      {formError && (
        <div className="ptk-notice" role="status">
          The form fields couldn&apos;t be loaded, so this PDF can only be read here.
        </div>
      )}
      {saveNotice?.signed && (
        <div className="ptk-notice" role="alert">
          <span>
            This PDF is digitally signed. A filled-in copy is a changed file, so its signature
            won&apos;t be valid any more.
          </span>
          <button
            type="button"
            className="ptk-notice-button"
            onClick={() => saveCopy(saveNotice.fileName, true)}
          >
            Download anyway
          </button>
          <button
            type="button"
            className="ptk-notice-button"
            onClick={() => setSaveNotice(null)}
            autoFocus
          >
            Cancel
          </button>
        </div>
      )}
      {saveNotice?.error && (
        <div className="ptk-notice ptk-notice-error" role="alert">
          Couldn&apos;t save a filled-in copy. {saveNotice.error}
        </div>
      )}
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
