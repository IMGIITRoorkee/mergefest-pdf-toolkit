import React from "react";

import { useStore } from "./store.js";

function PencilIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path
        d="M10.5 2.5 13.5 5.5 5.5 13.5H2.5V10.5ZM9 4l3 3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// "Fill in" and Download, at the end of the toolbar.
export function ToolbarButtons({ form, compact, ready, downloadName, downloadIcon, url }) {
  const { filling, saving } = useStore(form.store);
  return (
    <>
      <button
        type="button"
        className="ptk-button ptk-fill-toggle"
        aria-pressed={filling}
        onClick={() => form.setFilling(!filling)}
        disabled={!ready}
        aria-label={compact ? "Fill in" : undefined}
        title={compact ? "Fill in" : undefined}
      >
        {compact ? <PencilIcon /> : "Fill in"}
      </button>
      {/* Saves a filled-in copy instead of the file as it is. */}
      <button
        type="button"
        className="ptk-button ptk-download"
        onClick={() => form.download({ fileName: downloadName, url })}
        disabled={!ready || saving}
        aria-label={compact ? "Download" : undefined}
        title={compact ? "Download" : undefined}
      >
        {compact ? downloadIcon : saving ? "Saving…" : "Download"}
      </button>
    </>
  );
}

const HINTS = {
  text: "Click or tap the page where the text should start.",
  tick: "Click or tap the page where the tick goes.",
};

// Under the toolbar: the Fill in tools, and messages about the form.
export function Bar({ form }) {
  const { filling, tool, notice } = useStore(form.store);
  return (
    <>
      {form.xfaOnly && (
        <div className="ptk-notice" role="status">
          This form was made with XFA, which can&apos;t be filled in here. Download it and open it
          in Adobe Acrobat Reader.
        </div>
      )}
      {filling && (
        <div className="ptk-notice ptk-fillbar" role="group" aria-label="Fill in">
          {[
            ["text", "Text"],
            ["tick", "Tick"],
          ].map(([name, label]) => (
            <button
              key={name}
              type="button"
              className="ptk-notice-button"
              aria-pressed={tool === name}
              onClick={() => form.setTool(name)}
            >
              {label}
            </button>
          ))}
          <span>{HINTS[tool]}</span>
        </div>
      )}
      {notice?.signed && (
        <div className="ptk-notice" role="alert">
          <span>
            This PDF is digitally signed. A filled-in copy is a changed file, so its signature
            won&apos;t be valid any more.
          </span>
          <button
            type="button"
            className="ptk-notice-button"
            onClick={() =>
              form.download({ fileName: notice.fileName, url: notice.url, confirmed: true })
            }
          >
            Download anyway
          </button>
          <button
            type="button"
            className="ptk-notice-button"
            onClick={() => form.dismissNotice()}
            autoFocus
          >
            Cancel
          </button>
        </div>
      )}
      {notice?.error && (
        <div className="ptk-notice ptk-notice-error" role="alert">
          Couldn&apos;t save a filled-in copy. {notice.error}
        </div>
      )}
    </>
  );
}
