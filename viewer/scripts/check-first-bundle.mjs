import console from "node:console";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { exit } from "node:process";
import { fileURLToPath } from "node:url";

const MARKER = "InvalidPDFException";
const dist = join(dirname(fileURLToPath(import.meta.url)), "..", "dist-demo");
const html = readFileSync(join(dist, "index.html"), "utf8");

const files = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+\.m?js)"/g)].map(
  (match) => match[1],
);

if (files.length === 0) {
  console.error("Found no scripts in dist-demo/index.html. Did the build run?");
  exit(1);
}

const bad = files.filter((file) => readFileSync(join(dist, file), "utf8").includes(MARKER));
if (bad.length > 0) {
  console.error(`PDF.js is in the first download again: ${bad.join(", ")}`);
  console.error("Load pdfjs-dist with import() inside src/pdfjs.js only.");
  exit(1);
}
console.log(`PDF.js is not in the first download (${files.join(", ")}).`);
