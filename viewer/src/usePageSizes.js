import { useEffect, useState } from "react";

// The size of every page at scale 1, needed to lay out the whole document
// before any page is drawn.
export default function usePageSizes(pdf) {
  const [loaded, setLoaded] = useState({ pdf: null, sizes: null, exact: false });

  useEffect(() => {
    if (!pdf) return undefined;

    let cancelled = false;

    async function fetchSizes() {
      const firstPage = await pdf.getPage(1);
      if (cancelled) return;

      const firstViewport = firstPage.getViewport({ scale: 1 });
      const initialSize = { width: firstViewport.width, height: firstViewport.height };
      const isSingle = pdf.numPages <= 1;
      setLoaded({ pdf, sizes: Array(pdf.numPages).fill(initialSize), exact: isSingle });

      if (isSingle) return;

      const numbers = Array.from({ length: pdf.numPages - 1 }, (_, i) => i + 2);
      const pages = await Promise.all(numbers.map((n) => pdf.getPage(n)));
      if (cancelled) return;

      const sizes = [initialSize];
      for (const page of pages) {
        const { width, height } = page.getViewport({ scale: 1 });
        sizes.push({ width, height });
      }

      setLoaded({ pdf, sizes, exact: true });
    }

    fetchSizes();

    return () => {
      cancelled = true;
    };
  }, [pdf]);

  if (!pdf || loaded.pdf !== pdf) {
    return { pageSizes: null, sizesExact: false };
  }
  return { pageSizes: loaded.sizes, sizesExact: loaded.exact };
}
