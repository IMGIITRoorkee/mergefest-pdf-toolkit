import { useEffect, useState } from "react";

import { getPdfjs } from "./pdfjs.js";

const NOTHING = { form: null, error: null };

// Loads the form code (a separate chunk) for a fillable viewer, and reads the
// document's form. Viewers without the fillable prop never load it.
export default function useForm(pdf, fillable) {
  const [loaded, setLoaded] = useState({ pdf: null, ...NOTHING });

  useEffect(() => {
    if (!pdf || !fillable) return undefined;
    let cancelled = false;
    Promise.all([import("./forms/index.jsx"), getPdfjs()])
      .then(([forms, pdfjs]) => forms.openForm(pdf, pdfjs))
      .then(
        (form) => {
          if (!cancelled) setLoaded({ pdf, form, error: null });
        },
        (error) => {
          if (!cancelled) setLoaded({ pdf, form: null, error });
        },
      );
    return () => {
      cancelled = true;
    };
  }, [pdf, fillable]);

  return fillable && loaded.pdf === pdf ? loaded : NOTHING;
}
