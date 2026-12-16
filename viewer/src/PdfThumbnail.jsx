import React, { useEffect, useRef, useState } from "react";

import PdfPage from "./PdfPage.jsx";
import useDocument from "./useDocument.js";
import useInView from "./useInView.js";

// A small picture of one page, e.g. for a list of notices. The PDF is only
// fetched once the thumbnail scrolls near the screen.
export default function PdfThumbnail({ url, thumbnailUrl, page = 1, width = 120, className }) {
  const ref = useRef(null);
  const inView = useInView(ref);
  const [thumbnailFailed, setThumbnailFailed] = useState(false);

  useEffect(() => {
    setThumbnailFailed(false);
  }, [thumbnailUrl]);

  const showThumbnail = page === 1 && Boolean(thumbnailUrl) && !thumbnailFailed;
  const { pdf, error } = useDocument(inView && !showThumbnail ? url : null);
  const number = pdf ? Math.min(page, pdf.numPages) : page;
  const [loaded, setLoaded] = useState({ pdf: null, number: null, size: null });

  useEffect(() => {
    if (!pdf) return undefined;

    let cancelled = false;
    pdf.getPage(number).then((p) => {
      if (!cancelled) setLoaded({ pdf, number, size: p.getViewport({ scale: 1 }) });
    });
    return () => {
      cancelled = true;
    };
  }, [pdf, number]);

  const size = pdf && loaded.pdf === pdf && loaded.number === number ? loaded.size : null;
  const scale = size ? width / size.width : null;
  // A4 proportions until the real size is known.
  const height = size ? Math.floor(size.height * scale) : Math.round(width * Math.SQRT2);

  return (
    <div
      ref={ref}
      className={className ? `ptk-thumbnail ${className}` : "ptk-thumbnail"}
      style={{ width, height }}
    >
      {inView && showThumbnail && (
        <img
          className="ptk-thumbnail-image"
          src={thumbnailUrl}
          alt=""
          onError={() => setThumbnailFailed(true)}
        />
      )}
      {size && (
        <PdfPage pdf={pdf} number={number} width={width} height={height} scale={scale} visible />
      )}
      {error && <span className="ptk-thumbnail-error">PDF</span>}
    </div>
  );
}
