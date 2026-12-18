import React, { memo, useEffect, useRef, useState } from "react";

import { cappedPixelRatio } from "./layout.js";
import { renderTextLayer } from "./pdfjs.js";

function releaseCanvas(canvas) {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

function PdfPage({
  pdf,
  number,
  width,
  height,
  scale,
  visible,
  tile,
  highlights,
  style,
  onDrawn,
  onError,
  onNavigate,
  decorative = false,
}) {
  const canvasRef = useRef(null);
  const tileCanvasRef = useRef(null);
  const textLayerRef = useRef(null);
  const drawnAt = useRef(null);
  const tileDrawnAt = useRef(null);
  const textBuiltAt = useRef(null);
  const [failed, setFailed] = useState(false);
  const [annotations, setAnnotations] = useState([]);

  const ratio = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  const baseRatio = cappedPixelRatio(width, height, ratio);
  const overCap = baseRatio < ratio;

  // Render the main PDF page.
  useEffect(() => {
    if (!visible) {
      releaseCanvas(canvasRef.current);
      drawnAt.current = null;
      return undefined;
    }

    const drawKey = `${scale}:${baseRatio}`;
    if (drawnAt.current === drawKey) return undefined;

    let cancelled = false;
    let task = null;

    pdf
      .getPage(number)
      .then((page) => {
        if (cancelled) return undefined;

        const viewport = page.getViewport({ scale: scale * baseRatio });
        const canvas = canvasRef.current;

        drawnAt.current = null;
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);

        task = page.render({ canvas, viewport });

        return task.promise.then(() => {
          drawnAt.current = drawKey;
          if (!cancelled) onDrawn?.();
        });
      })
      .catch((error) => {
        if (!cancelled && error.name !== "RenderingCancelledException") {
          setFailed(true);
          onError?.();
        }
      });

    return () => {
      cancelled = true;
      if (task) task.cancel();
    };
  }, [pdf, number, scale, visible, baseRatio, onDrawn, onError]);

  // Render the high-resolution tile when the page exceeds the pixel cap.
  useEffect(() => {
    const tileCanvas = tileCanvasRef.current;

    if (!visible || !overCap || !tile) {
      releaseCanvas(tileCanvas);
      tileDrawnAt.current = null;
      return undefined;
    }

    const tileRatio = cappedPixelRatio(tile.width, tile.height, ratio);
    const tileKey = `${scale}:${tile.left}:${tile.top}:${tile.width}:${tile.height}:${tileRatio}`;

    if (tileDrawnAt.current === tileKey) return undefined;

    let cancelled = false;
    let task = null;

    tileDrawnAt.current = null;
    if (tileCanvas) tileCanvas.style.visibility = "hidden";

    pdf
      .getPage(number)
      .then((page) => {
        if (cancelled || !tileCanvasRef.current) return undefined;

        const canvas = tileCanvasRef.current;
        const viewport = page.getViewport({ scale: scale * tileRatio });

        canvas.width = Math.floor(tile.width * tileRatio);
        canvas.height = Math.floor(tile.height * tileRatio);

        const transform = [1, 0, 0, 1, -tile.left * tileRatio || 0, -tile.top * tileRatio || 0];

        task = page.render({ canvas, viewport, transform });

        return task.promise.then(() => {
          tileDrawnAt.current = tileKey;
          if (!cancelled) canvas.style.visibility = "visible";
        });
      })
      .catch((error) => {
        if (!cancelled && error.name !== "RenderingCancelledException") {
          setFailed(true);
        }
      });

    return () => {
      cancelled = true;
      if (task) task.cancel();
    };
  }, [pdf, number, scale, visible, overCap, ratio, tile]);

  // Build the selectable text layer.
  useEffect(() => {
    if (!visible || decorative || textBuiltAt.current === scale) {
      return undefined;
    }

    let cancelled = false;
    let task = null;

    pdf
      .getPage(number)
      .then((page) => {
        if (cancelled) return undefined;

        const container = textLayerRef.current;
        if (!container) return undefined;

        container.replaceChildren();
        container.style.setProperty("--total-scale-factor", String(scale));

        const viewport = page.getViewport({ scale });
        const textContentSource = page.streamTextContent();

        task = renderTextLayer({ textContentSource, container, viewport });

        return task.promise.then(() => {
          textBuiltAt.current = scale;
        });
      })
      .catch((error) => {
        if (!cancelled && error.name !== "AbortException") {
          setFailed(true);
          onError?.();
        }
      });

    return () => {
      cancelled = true;
      if (task) task.cancel();
    };
  }, [pdf, number, scale, visible, decorative, onError]);

  // Load PDF link annotations and position them over the page.
  useEffect(() => {
    if (!visible || decorative) {
      return undefined;
    }

    let cancelled = false;

    pdf
      .getPage(number)
      .then(async (page) => {
        const items =
          typeof page.getAnnotations === "function"
            ? await page.getAnnotations({ intent: "display" })
            : [];

        if (cancelled) return;

        const viewport = page.getViewport({ scale });

        const links = items
          .filter((item) => item.subtype === "Link" && item.rect)
          .map((item) => {
            const rect = viewport.convertToViewportRectangle(item.rect);

            return {
              id: item.id,
              url: item.url,
              dest: item.dest,
              action: item.action,
              title: item.title,
              style: {
                position: "absolute",
                left: Math.min(rect[0], rect[2]),
                top: Math.min(rect[1], rect[3]),
                width: Math.abs(rect[2] - rect[0]),
                height: Math.abs(rect[3] - rect[1]),
              },
            };
          });

        if (!cancelled) setAnnotations(links);
      })
      .catch(() => {
        if (!cancelled) setAnnotations([]);
      });

    return () => {
      cancelled = true;
    };
  }, [pdf, number, scale, visible, decorative]);

  return (
    <div className="ptk-page" style={{ width, height, ...style }} data-page={number}>
      <canvas
        ref={canvasRef}
        style={{ width, height }}
        role={decorative ? undefined : "img"}
        aria-label={decorative ? undefined : `Page ${number}`}
        aria-hidden={decorative || undefined}
      />

      {overCap && tile && (
        <canvas
          ref={tileCanvasRef}
          className="ptk-page-tile"
          style={{
            position: "absolute",
            left: tile.left,
            top: tile.top,
            width: tile.width,
            height: tile.height,
            pointerEvents: "none",
          }}
        />
      )}

      <div ref={textLayerRef} className="textLayer" />

      {highlights && highlights.length > 0 && (
        <div className="ptk-highlights" aria-hidden="true">
          {highlights.map((h) => (
            <span
              key={h.id}
              className={`ptk-highlight ptk-highlight-${h.type}`}
              data-active={h.active ? "true" : undefined}
              data-change-type={h.type}
              style={{
                left: h.x * scale,
                top: h.y * scale,
                width: h.width * scale,
                height: h.height * scale,
              }}
            />
          ))}
        </div>
      )}

      {!decorative &&
        visible &&
        annotations.map((annotation, index) => {
          const internal = Boolean(annotation.dest || annotation.action);

          return (
            <a
              key={annotation.id || index}
              className="ptk-pdf-link"
              style={annotation.style}
              href={annotation.url || "#"}
              target={annotation.url ? "_blank" : undefined}
              rel={annotation.url ? "noopener noreferrer" : undefined}
              aria-label={
                annotation.title || (internal ? "Internal PDF link" : "External PDF link")
              }
              onClick={(event) => {
                if (internal) {
                  event.preventDefault();
                  onNavigate?.(annotation.dest, annotation.action);
                }
              }}
            />
          );
        })}

      {failed && <span className="ptk-page-error">This page couldn&apos;t be shown.</span>}
    </div>
  );
}

export default memo(PdfPage);
