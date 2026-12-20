import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

import { resetDimPagesForTests } from "../src/dimPages.js";

afterEach(() => {
  cleanup();
  // The reader's "Dim pages" choice is kept in storage and in memory.
  window.localStorage.clear();
  resetDimPagesForTests();
});
