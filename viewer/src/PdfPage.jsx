import React, { useEffect, useRef, useState } from "react";

import { renderTextLayer } from "./pdfjs.js";

export default function PdfPage({ pdf, number, width, height, scale, visible, style }) {
  const canvasRef = useRef(null);
  const textLayerRef = useRef(null);
  const drawnAt = useRef(null);
  const textBuiltAt = useRef(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!visible || drawnAt.current === scale) return undefined;

    let cancelled = false;
    let task = null;
    pdf
      .getPage(number)
      .then((page) => {
        if (cancelled) return undefined;
        // Draw at the screen's real pixel density so text isn't blurry on
        // phones and high-DPI laptops. CSS then shrinks it back to size.
        const ratio = window.devicePixelRatio || 1;
        const viewport = page.getViewport({ scale: scale * ratio });
        const canvas = canvasRef.current;
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        task = page.render({ canvas, viewport });
        return task.promise.then(() => {
          drawnAt.current = scale;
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
  }, [pdf, number, scale, visible]);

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

  return (
    <div className="ptk-page" style={{ width, height, ...style }} data-page={number}>
      <canvas ref={canvasRef} style={{ width, height }} role="img" aria-label={`Page ${number}`} />
      <div ref={textLayerRef} className="textLayer" />
      {failed && <span className="ptk-page-error">This page couldn't be shown.</span>}
    </div>
  );
}
