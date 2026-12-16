import React from "react";
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";

import { highlight } from "../demo/highlight.jsx";

describe("highlight", () => {
  it("highlights the searched phrase", () => {
    const { container } = render(<p>{highlight("Bring your identity card.", "identity card")}</p>);

    const mark = container.querySelector("mark");

    expect(mark).not.toBeNull();
    expect(mark.textContent).toBe("identity card");
  });

  it("matches without considering uppercase and lowercase", () => {
    const { container } = render(<p>{highlight("IDENTITY CARD", "identity card")}</p>);

    expect(container.querySelector("mark")?.textContent).toBe("IDENTITY CARD");
  });

  it("highlights multiple matches", () => {
    const { container } = render(<p>{highlight("card and card", "card")}</p>);

    expect(container.querySelectorAll("mark")).toHaveLength(2);
  });

  it("handles special regex characters", () => {
    const { container } = render(<p>{highlight("a*b", "*")}</p>);

    expect(container.querySelector("mark")?.textContent).toBe("*");
  });

  it("returns the original snippet for an empty query", () => {
    const { container } = render(<p>{highlight("Hello world", "   ")}</p>);

    expect(container.querySelector("mark")).toBeNull();
    expect(container.textContent).toBe("Hello world");
  });
  it("ignores repeated spaces in the query", () => {
    const { container } = render(
      <p>{highlight("Bring your identity card.", "identity   card")}</p>,
    );

    const mark = container.querySelector("mark");

    expect(mark).not.toBeNull();
    expect(mark.textContent).toBe("identity card");
  });
});
