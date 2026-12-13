<!-- Title: say what this PR does, e.g. "Add a jump-to-page box to the toolbar". It becomes the commit message, so leave out issue numbers and prefixes like "feat:". -->

Closes #

## Summary

<!-- Show the change, don't only describe it. Pick the smallest view that makes it clear:
     - a diff of a file tree, call tree or component tree, with + and - lines
     - pseudocode for new logic
     - a Mermaid diagram for data flow
     Here that could be a call tree for backend changes, or a diff of the viewer's component tree.
     Then a line or two on how you did it, why this way, and anything you tried that didn't work. -->

## Evidence

<!-- Proof that it works, as a before and after. Viewer or demo: screenshots, with a before and after if you changed existing UI, and a screen recording for scrolling, zooming or anything that moves. Backend: the output of the command or API call you changed. -->

- **Before:**
  **After:**

Tested on:

- Browser and OS (or phone):
- Python / Node version:

## Merge Danger

**Door:** <!-- "two-way" if reverting the PR undoes it cleanly. "one-way" if it's hard to undo, e.g. it adds a migration or changes stored text, so undoing it needs a data fix. -->

**Blast Radius:** <!-- One or two words for what could break if this is wrong, e.g. "none", "viewer", "search results", "Omniport apps using the viewer". -->

## Checklist

- [ ] This PR closes exactly one issue, and I'm assigned to it
- [ ] The checks in CONTRIBUTING.md pass locally: `pytest`, `ruff check .` and `ruff format .` in `backend/`, `npm test`, `npm run lint`, `npm run format` and `npm run build` in `viewer/`
- [ ] Added or updated tests if behaviour changed
- [ ] I've read [CONTRIBUTING.md](https://github.com/IMGIITRoorkee/mergefest-pdf-toolkit/blob/main/CONTRIBUTING.md) and filled in every section above
- [ ] Any PDF I added is made up or was already published to all students

## AI tools used

<!-- Which tools, and for what. "None" is fine. -->
