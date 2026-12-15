export const PAGE_GAP = 12;
export const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

// Where each page sits in the scrolling column. Sizes are in PDF points, i.e.
// at scale 1. Must match the CSS: PAGE_GAP above the first page and below
// every page.
export function layoutPages(sizes, scale, gap = PAGE_GAP) {
  let top = gap;
  return sizes.map((size) => {
    const box = {
      top,
      width: Math.floor(size.width * scale),
      height: Math.floor(size.height * scale),
    };
    top += box.height + gap;
    return box;
  });
}

// The page being read: the last one whose top edge has passed a line a third
// of the way down the view. At the very top that's always page 1, and at the
// very bottom the last page, even if it's too short to reach the line.
export function currentPage(layout, scrollTop, viewHeight) {
  if (layout.length === 0 || scrollTop <= 0) return 1;

  const last = layout[layout.length - 1];
  if (scrollTop + viewHeight >= last.top + last.height) return layout.length;

  const line = scrollTop + viewHeight / 3;
  let low = 0;
  let high = layout.length - 1;
  let page = 1;

  while (low <= high) {
    const mid = (low + high) >> 1;
    if (layout[mid].top <= line) {
      page = mid + 1;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return page;
}

// Pages on screen, plus a screen's worth above and below, so they're drawn
// before the reader scrolls to them.
export function pagesNear(layout, scrollTop, viewHeight) {
  if (layout.length === 0) return [];

  const from = scrollTop - viewHeight;
  const to = scrollTop + 2 * viewHeight;

  let low = 0;
  let high = layout.length - 1;
  let first = layout.length;

  while (low <= high) {
    const mid = (low + high) >> 1;
    const box = layout[mid];
    if (box.top + box.height > from) {
      first = mid;
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }

  const pages = [];
  for (let i = first; i < layout.length; i += 1) {
    if (layout[i].top >= to) break;
    pages.push(i + 1);
  }
  return pages;
}

export function zoomIn(scale) {
  const next = ZOOM_STEPS.find((step) => step > scale + 0.01);
  return next === undefined ? scale : next;
}

export function zoomOut(scale) {
  const smaller = ZOOM_STEPS.filter((step) => step < scale - 0.01);
  return smaller.length ? smaller[smaller.length - 1] : scale;
}

export function fitWidth(pageWidth, viewWidth, gap = PAGE_GAP) {
  const scale = (viewWidth - 2 * gap) / pageWidth;
  return Math.min(Math.max(scale, ZOOM_STEPS[0]), ZOOM_STEPS[ZOOM_STEPS.length - 1]);
}
