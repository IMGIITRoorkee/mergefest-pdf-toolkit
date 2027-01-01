import { describe, expect, it } from "vitest";

import { diffTokens } from "../src/diff.js";
import { buildPoints, mapPosition } from "../src/syncScroll.js";

// One word per token, ten words per line, forty lines per page.
function tokens(lines) {
  return lines.flatMap((line, i) =>
    line.split(" ").map((text, j) => ({
      text,
      page: Math.floor(i / 40) + 1,
      pageHeight: 800,
      x: j * 40,
      y: 100 + (i % 40) * 15,
      width: 30,
      height: 10,
    })),
  );
}

const line = (name, i) => Array.from({ length: 10 }, (_, j) => `${name}${i}w${j}`).join(" ");
const block = (name, length) => Array.from({ length }, (_, i) => line(name, i));
const same = block("same", 80);
const longer = [...same.slice(0, 5), ...block("added", 10), ...same.slice(5)];

// Where line `i` is, in pages from the start.
const at = (i) => Math.floor(i / 40) + (100 + (i % 40) * 15) / 800;

describe("scrolling two versions together", () => {
  const points = buildPoints(diffTokens(tokens(same), tokens(longer)).anchors);

  it("finds the same text below an added paragraph, also on the next page", () => {
    expect(mapPosition(points, at(20), 0)).toBeCloseTo(at(30));
    expect(mapPosition(points, at(35), 0)).toBeCloseTo(at(45));
    expect(mapPosition(points, at(45), 1)).toBeCloseTo(at(35));
  });

  it("waits, without jumping back or forth, inside a block only one side has", () => {
    const inside = [7, 9, 11, 13].map((i) => mapPosition(points, at(i), 1));
    inside.forEach((position) => expect(position).toBeCloseTo(at(5)));
  });

  it("handles a removed paragraph the same way", () => {
    const removed = buildPoints(diffTokens(tokens(longer), tokens(same)).anchors);
    expect(mapPosition(removed, at(30), 0)).toBeCloseTo(at(20));
  });

  it("never goes backwards while one side goes forwards", () => {
    for (const from of [0, 1]) {
      let last = 0;
      for (let position = 0; position < 2.2; position += 0.01) {
        const mapped = mapPosition(points, position, from);
        expect(mapped).toBeGreaterThanOrEqual(last - 1e-9);
        last = mapped;
      }
    }
  });

  it("has nothing to match for scans and unrelated documents", () => {
    expect(diffTokens([], tokens(same)).anchors).toBeUndefined();
    const unrelated = diffTokens(tokens(same), tokens(block("other", 80)));
    expect(buildPoints(unrelated.anchors || [])).toEqual([]);
  });
});
