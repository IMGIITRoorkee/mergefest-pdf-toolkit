import { useEffect, useMemo, useRef, useState } from "react";

const SLICE_BUDGET_MS = 8;

function normalizeWhitespace(raw) {
  return raw.replace(/\s+/g, " ").trim();
}

async function extractPageText(page) {
  if (typeof page.getTextContent === "function") {
    const content = await page.getTextContent();
    const raw = (content?.items ?? [])
      .map((item) => (typeof item === "string" ? item : (item.str ?? "")))
      .join("");
    return normalizeWhitespace(raw);
  }
  if (typeof page.streamTextContent === "function") {
    const source = page.streamTextContent();
    if (typeof source === "string") return normalizeWhitespace(source);
  }
  return "";
}

function findMatchesInText(text, needle) {
  if (!text || !needle) return [];
  const lower = text.toLowerCase();
  const ranges = [];
  let from = 0;
  while (from <= lower.length - needle.length) {
    const idx = lower.indexOf(needle, from);
    if (idx === -1) break;
    ranges.push({ start: idx, end: idx + needle.length });
    from = idx + needle.length;
  }
  return ranges;
}

function buildSearchOrder(numPages, startPage) {
  const first = Math.min(Math.max(startPage || 1, 1), numPages);
  const order = [first];
  for (let p = 1; p <= numPages; p += 1) {
    if (p !== first) order.push(p);
  }
  return order;
}

function collectMatches(cache, numPages, needle) {
  const all = [];
  for (let p = 1; p <= numPages; p += 1) {
    const text = cache.get(p);
    if (!text) continue;
    const ranges = findMatchesInText(text, needle);
    for (let i = 0; i < ranges.length; i += 1) {
      all.push({
        page: p,
        pageMatchIndex: i,
        start: ranges[i].start,
        end: ranges[i].end,
      });
    }
  }
  return all;
}

function unwrapHighlights(container) {
  const marks = container.querySelectorAll("mark.ptk-highlight");
  if (marks.length === 0) return;
  const parents = new Set();
  marks.forEach((mark) => {
    const parent = mark.parentNode;
    if (!parent) return;
    parents.add(parent);
    parent.replaceChild(document.createTextNode(mark.textContent || ""), mark);
  });
  parents.forEach((parent) => parent.normalize());
}

function buildTextMap(container) {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const segments = [];
  let normLength = 0;
  let lastWasSpace = true;

  let node = walker.nextNode();
  while (node) {
    const raw = node.nodeValue || "";
    const charOffsets = [];
    const normStart = normLength;

    for (let i = 0; i < raw.length; i += 1) {
      if (/\s/.test(raw[i])) {
        if (!lastWasSpace) {
          charOffsets.push(i);
          normLength += 1;
          lastWasSpace = true;
        }
      } else {
        charOffsets.push(i);
        normLength += 1;
        lastWasSpace = false;
      }
    }

    if (charOffsets.length > 0) {
      segments.push({ node, normStart, normEnd: normLength, charOffsets });
    }
    node = walker.nextNode();
  }

  if (lastWasSpace && normLength > 0) {
    const lastSeg = segments[segments.length - 1];
    if (lastSeg) {
      lastSeg.charOffsets.pop();
      lastSeg.normEnd -= 1;
      if (lastSeg.charOffsets.length === 0) segments.pop();
    }
  }

  return segments;
}

export function highlightTextLayer(container, matches, activePageMatchIndex = -1) {
  if (!container) return;
  unwrapHighlights(container);
  if (!matches || matches.length === 0) return;

  const segments = buildTextMap(container);
  if (segments.length === 0) return;

  let activeMark = null;

  for (let m = matches.length - 1; m >= 0; m -= 1) {
    const { start, end } = matches[m];
    const isCurrent = m === activePageMatchIndex;

    for (let s = segments.length - 1; s >= 0; s -= 1) {
      const seg = segments[s];
      if (seg.normEnd <= start || seg.normStart >= end) continue;

      const localStart = Math.max(start, seg.normStart) - seg.normStart;
      const localEnd = Math.min(end, seg.normEnd) - seg.normStart;
      const rawStart = seg.charOffsets[localStart];
      const rawEnd = seg.charOffsets[localEnd - 1] + 1;

      let targetNode = seg.node;
      if (rawEnd < targetNode.nodeValue.length) {
        targetNode.splitText(rawEnd);
      }
      if (rawStart > 0) {
        targetNode = targetNode.splitText(rawStart);
      }

      const mark = document.createElement("mark");
      mark.className = isCurrent ? "ptk-highlight ptk-highlight-current" : "ptk-highlight";
      targetNode.parentNode.insertBefore(mark, targetNode);
      mark.appendChild(targetNode);
      if (isCurrent) activeMark = mark;
    }
  }

  if (activeMark && typeof activeMark.scrollIntoView === "function") {
    activeMark.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}

export default function useDocumentSearch(pdf, query, currentPage = 1) {
  const cacheRef = useRef({ pdf: null, pages: new Map() });
  const [state, setState] = useState({ pdf: null, query: "", matches: [], searching: false });

  const trimmed = typeof query === "string" ? query.trim() : "";

  useEffect(() => {
    if (!pdf || !trimmed) return undefined;

    if (cacheRef.current.pdf !== pdf) {
      cacheRef.current = { pdf, pages: new Map() };
    }
    const cache = cacheRef.current.pages;
    const needle = trimmed.toLowerCase();
    const order = buildSearchOrder(pdf.numPages, currentPage);

    let cancelled = false;

    async function run() {
      if (cache.size === pdf.numPages) {
        setState({
          pdf,
          query: trimmed,
          matches: collectMatches(cache, pdf.numPages, needle),
          searching: false,
        });
        return;
      }

      setState({
        pdf,
        query: trimmed,
        matches: collectMatches(cache, pdf.numPages, needle),
        searching: true,
      });

      let sliceStart = performance.now();
      for (const pageNumber of order) {
        if (cancelled) return;
        if (!cache.has(pageNumber)) {
          const page = await pdf.getPage(pageNumber);
          if (cancelled) return;
          const text = await extractPageText(page);
          if (cancelled) return;
          cache.set(pageNumber, text);

          if (performance.now() - sliceStart >= SLICE_BUDGET_MS) {
            setState({
              pdf,
              query: trimmed,
              matches: collectMatches(cache, pdf.numPages, needle),
              searching: true,
            });
            await new Promise((resolve) => {
              setTimeout(resolve, 0);
            });
            if (cancelled) return;
            sliceStart = performance.now();
          }
        }
      }

      if (!cancelled) {
        setState({
          pdf,
          query: trimmed,
          matches: collectMatches(cache, pdf.numPages, needle),
          searching: false,
        });
      }
    }

    run();

    return () => {
      cancelled = true;
    };
  }, [pdf, trimmed, currentPage]);

  const active = Boolean(pdf && trimmed && state.pdf === pdf && state.query === trimmed);
  const matches = useMemo(() => (active ? state.matches : []), [active, state.matches]);
  const searching = active ? state.searching : false;

  const matchesByPage = useMemo(() => {
    const map = new Map();
    for (const match of matches) {
      let list = map.get(match.page);
      if (!list) {
        list = [];
        map.set(match.page, list);
      }
      list.push(match);
    }
    return map;
  }, [matches]);

  return { matches, matchesByPage, searching };
}
