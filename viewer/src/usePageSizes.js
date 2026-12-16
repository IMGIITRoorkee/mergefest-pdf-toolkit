import { useEffect, useState } from "react";

// The size of every page at scale 1, needed to lay out the whole document.
export default function usePageSizes(pdf, rotation = 0) {
  const [loaded, setLoaded] = useState({
    pdf: null,
    rotation: null,
    sizes: null,
  });

  useEffect(() => {
    if (!pdf) return undefined;

    let cancelled = false;
    const numbers = Array.from({ length: pdf.numPages }, (_, i) => i + 1);

    Promise.all(numbers.map((n) => pdf.getPage(n))).then((pages) => {
      if (cancelled) return;

      const sizes = pages.map((page) => {
        const effectiveRotation = (page.rotate + rotation) % 360;
        const { width, height } = page.getViewport({
          scale: 1,
          rotation: effectiveRotation,
        });

        return { width, height };
      });

      setLoaded({ pdf, rotation, sizes });
    });

    return () => {
      cancelled = true;
    };
  }, [pdf, rotation]);

  return pdf && loaded.pdf === pdf && loaded.rotation === rotation
    ? loaded.sizes
    : null;
}