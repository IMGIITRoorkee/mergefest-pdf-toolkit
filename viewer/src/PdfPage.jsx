import React, { useEffect, useRef, useState } from "react";

import { cappedPixelRatio } from "./layout.js";
import { renderTextLayer } from "./pdfjs.js";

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
  style,
  onDrawn,
  onError,
  decorative = false,
  form,
}) {
  const canvasRef = useRef(null);
  const tileCanvasRef = useRef(null);
  const textLayerRef = useRef(null);
  const drawnAt = useRef(null);
  const tileDrawnAt = useRef(null);
  const textBuiltAt = useRef(null);
  const [failed, setFailed] = useState(false);
  // With a fillable form: the div PDF.js puts the fields in, the shown
  // fields, the scale they should be at, and the check box and radio button
  // drawings the page canvas hands to them.
  const fieldsRef = useRef(null);
  const fields = useRef(null);
  const fieldsScale = useRef(scale);
  const [fieldCanvases] = useState(() => new Map());

  const ratio = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  const baseRatio = cappedPixelRatio(width, height, ratio);
  const overCap = baseRatio < ratio;

  useEffect(() => {
    if (!visible) {
      releaseCanvas(canvasRef.current);
      drawnAt.current = null;
      fieldCanvases.clear();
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
        task = page.render(
          form ? { canvas, viewport, ...form.drawOptions(fieldCanvases) } : { canvas, viewport },
        );
        return task.promise.then(() => {
          drawnAt.current = drawKey;
          fields.current?.refresh();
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
  }, [pdf, number, scale, visible, baseRatio, onDrawn, onError, form, fieldCanvases]);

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
        // The tile's own check box drawings are thrown away: the fields
        // show the ones from the page canvas.
        task = page.render(
          form
            ? { canvas, viewport, transform, ...form.drawOptions(new Map()) }
            : { canvas, viewport, transform },
        );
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
  }, [pdf, number, scale, visible, overCap, ratio, tile, form]);

  useEffect(() => {
    if (!visible || decorative || textBuiltAt.current === scale) return undefined;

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

  useEffect(() => {
    if (!form || !visible) return undefined;

    let cancelled = false;
    let shown = null;
    pdf
      .getPage(number)
      .then((page) => {
        if (cancelled || !fieldsRef.current) return undefined;
        const at = fieldsScale.current;
        return form
          .showFields({ page, div: fieldsRef.current, scale: at, canvasMap: fieldCanvases })
          .then((layer) => {
            if (cancelled) {
              layer.destroy();
              return;
            }
            shown = layer;
            fields.current = layer;
            if (fieldsScale.current !== at) layer.zoom(fieldsScale.current);
          });
      })
      .catch((error) => {
        if (!cancelled) console.error(`Couldn't show the form fields on page ${number}.`, error);
      });

    return () => {
      cancelled = true;
      if (shown) shown.destroy();
      fields.current = null;
    };
  }, [form, pdf, number, visible, fieldCanvases]);

  useEffect(() => {
    if (fieldsScale.current === scale) return;
    fieldsScale.current = scale;
    fields.current?.zoom(scale);
  }, [scale]);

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
      {form && <div ref={fieldsRef} className="annotationLayer" />}
      {failed && <span className="ptk-page-error">This page couldn&apos;t be shown.</span>}
    </div>
  );
}
