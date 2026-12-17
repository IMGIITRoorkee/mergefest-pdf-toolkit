import React from "react";
import ReactDOM from "react-dom";
import { PdfViewer, setWorkerSrc } from "pdf-toolkit-viewer";
import "pdf-toolkit-viewer/dist/pdf-toolkit-viewer.css";

setWorkerSrc("pdf.worker.min.mjs");

function App() {
  return React.createElement(
    "div",
    { style: { height: "100vh" } },
    React.createElement(PdfViewer, { url: "sample.pdf" }),
  );
}

ReactDOM.render(React.createElement(App), document.getElementById("root"));
