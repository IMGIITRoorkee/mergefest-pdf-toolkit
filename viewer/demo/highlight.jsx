import React from "react";

export function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function highlight(snippet, query) {
  const trimmed = query.replace(/\s+/g, " ").trim();

  if (!trimmed) return snippet;

  const regex = new RegExp(`(${escapeRegExp(trimmed)})`, "i");

  return snippet
    .split(regex)
    .map((piece, index) => (index % 2 === 1 ? <mark key={index}>{piece}</mark> : piece));
}
