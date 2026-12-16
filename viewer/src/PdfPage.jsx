import React, { useEffect, useRef, useState } from "react";

import { cappedPixelRatio } from "./layout.js";
import { renderTextLayer } from "./pdfjs.js";
import { highlightTextLayer } from "./useDocumentSearch.js";

const EMPTY_MATCHES = [];

function releaseCanvas(canvas) {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

export default function PdfPage({
  pdf,
  number,
  width,
  height,
  scale,
  visible,
  tile,
  matches = EMPTY_MATCHES,
  activePageMatchIndex = -1,
  style,
}) {
  const canvasRef = useRef(null);
  const tileCanvasRef = useRef(null);
  const textLayerRef = useRef(null);
  const drawnAt = useRef(null);
  const tileDrawnAt = useRef(null);
  const textBuiltAt = useRef(null);
  const [textVersion, setTextVersion] = useState(0);
  const [failed, setFailed] = useState(false);

  const ratio = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  const baseRatio = cappedPixelRatio(width, height, ratio);
  const overCap = baseRatio < ratio;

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
        // Draw at the screen's real pixel density (capped so mobile browsers
        // don't drop huge canvases). CSS then scales it to width x height.
        const viewport = page.getViewport({ scale: scale * baseRatio });
        const canvas = canvasRef.current;
        // Resizing clears the canvas, so invalidate drawnAt immediately in
        // case this render is cancelled before it finishes (e.g. zoom back).
        drawnAt.current = null;
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        task = page.render({ canvas, viewport });
        return task.promise.then(() => {
          drawnAt.current = drawKey;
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
  }, [pdf, number, scale, visible, baseRatio]);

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
    // Hide the stale overlay while redrawing so the base canvas shows cleanly
    // underneath, and invalidate tileDrawnAt so scrolling back redraws it.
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

  useEffect(() => {
    if (!visible || textBuiltAt.current === scale) return undefined;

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
          if (!cancelled) setTextVersion((v) => v + 1);
        });
      })
      .catch((error) => {
        if (!cancelled && error.name !== "AbortException") {
          setFailed(true);
        }
      });

    return () => {
      cancelled = true;
      if (task) task.cancel();
    };
  }, [pdf, number, scale, visible]);

  useEffect(() => {
    if (!visible) return;
    highlightTextLayer(textLayerRef.current, matches, activePageMatchIndex);
  }, [visible, textVersion, matches, activePageMatchIndex]);

  return (
    <div className="ptk-page" style={{ width, height, ...style }} data-page={number}>
      <canvas ref={canvasRef} style={{ width, height }} role="img" aria-label={`Page ${number}`} />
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
      {failed && <span className="ptk-page-error">This page couldn&apos;t be shown.</span>}
    </div>
  );
}
