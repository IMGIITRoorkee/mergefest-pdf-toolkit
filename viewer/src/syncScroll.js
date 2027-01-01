// Keeps the two sides of PdfCompare on the same text while one is scrolled.
//
// A position is "pages from the start": 1.5 is halfway down page 2. It doesn't
// depend on zoom or on the width of a side, so the two sides can differ in both.

// The line of a view whose text is kept level, as a share of its height.
const READING_LINE = 1 / 3;

const toPosition = ({ page, y, pageHeight }) => page - 1 + Math.min(Math.max(y / pageHeight, 0), 1);

/**
 * [old, new] positions of matching lines, increasing on both sides. Reading
 * order can jump back up a page (two columns, say), so only the longest run
 * that increases on both sides is used. Empty when there's nothing to match.
 */
export function buildPoints(anchors) {
  const pairs = anchors
    .map((anchor) => [toPosition(anchor.old), toPosition(anchor.new)])
    // Equal old positions in falling order, so only one of them can be picked.
    .sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const tails = [];
  const previous = [];
  pairs.forEach(([, position], i) => {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (pairs[tails[mid]][1] < position) low = mid + 1;
      else high = mid;
    }
    previous[i] = low > 0 ? tails[low - 1] : -1;
    tails[low] = i;
  });
  const points = [];
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = previous[i]) {
    points.push(pairs[i]);
  }
  return points.length ? [[0, 0], ...points.reverse()] : [];
}

/**
 * The position on the other side. `from` is 0 when `position` is on the old
 * side and 1 when it's on the new one.
 */
export function mapPosition(points, position, from) {
  const to = 1 - from;
  let low = 0;
  let high = points.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (points[mid][from] <= position) low = mid;
    else high = mid - 1;
  }
  const start = points[low];
  const end = points[low + 1];
  const moved = position - start[from];
  if (!end) return start[to] + moved;
  const here = end[from] - start[from];
  const there = end[to] - start[to];
  // This side has more in between (a block the other one lacks): the other
  // side moves as far as its next match, then waits there.
  if (there <= here || here === 0) return start[to] + Math.min(moved, there);
  // The other side has more in between, so it passes it faster.
  return start[to] + (moved * there) / here;
}

export const scrollerOf = (pane) => pane?.querySelector(".ptk-scroll") || null;

// Where each page is within the scrolled content, in pixels.
function pageBoxes(scroller) {
  const origin = scroller.getBoundingClientRect().top - scroller.scrollTop;
  return Array.from(scroller.querySelectorAll(".ptk-page[data-page]"), (page) => {
    const box = page.getBoundingClientRect();
    return { top: box.top - origin, height: box.height };
  });
}

/** The position on the reading line, or null if the side isn't shown. */
export function readPosition(scroller) {
  if (!scroller || !scroller.clientHeight) return null;
  const pages = pageBoxes(scroller);
  if (!pages.length) return null;
  const line = scroller.scrollTop + scroller.clientHeight * READING_LINE;
  const index = pages.findIndex((page) => line < page.top + page.height);
  if (index < 0) return pages.length;
  return index + Math.max(0, (line - pages[index].top) / pages[index].height);
}

export function scrollToPosition(scroller, position) {
  if (!scroller || !scroller.clientHeight) return;
  const pages = pageBoxes(scroller);
  if (!pages.length) return;
  const index = Math.min(Math.floor(position), pages.length - 1);
  const { top, height } = pages[index];
  const line = top + Math.min(position - index, 1) * height;
  scroller.scrollTop = Math.max(0, line - scroller.clientHeight * READING_LINE);
}
