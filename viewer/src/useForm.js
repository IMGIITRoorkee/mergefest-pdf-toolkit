import { useCallback, useEffect, useState } from "react";

import { getHindiAssetsUrl } from "./hindiAssets.js";
import { getPdfjs } from "./pdfjs.js";

const NOTHING = { form: null, error: null };

// Loads the form code (a separate chunk) for a fillable viewer, and reads the
// document's form. Viewers without the fillable prop never load it.
export default function useForm(pdf, fillable) {
  // Bumping this loads the form code again, for "Try again".
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState({ pdf: null, attempt: null, ...NOTHING });

  useEffect(() => {
    if (!pdf || !fillable) return undefined;
    let cancelled = false;
    Promise.all([import("./forms/index.jsx"), getPdfjs()])
      .then(([forms, pdfjs]) => forms.openForm(pdf, pdfjs, { hindiAssetsUrl: getHindiAssetsUrl }))
      .then(
        (form) => {
          if (!cancelled) setLoaded({ pdf, attempt, form, error: null });
        },
        (error) => {
          if (!cancelled) setLoaded({ pdf, attempt, form: null, error });
        },
      );
    return () => {
      cancelled = true;
    };
  }, [pdf, fillable, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const current = fillable && loaded.pdf === pdf && loaded.attempt === attempt ? loaded : NOTHING;
  return { form: current.form, error: current.error, retry };
}
