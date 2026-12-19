import workerSrc from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import React, { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { setHindiAssetsUrl, setWorkerSrc } from "../src/index.js";
import App from "./App.jsx";
import "./demo.css";

setWorkerSrc(workerSrc);
// Where demo/vite.config.js serves harfbuzz.wasm and the Hindi font.
setHindiAssetsUrl(`${import.meta.env.BASE_URL}hindi/`);

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
