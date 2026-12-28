import { isPermissionMode } from "~/core/permission-modes";
import type { WebviewMessage } from "~/view/messages";

// The mode dropdown on a stopped chat's row (see renderMode in row.ts): a
// pick resumes it in that mode right away, with no confirm.

const modeSelectOf = (target: EventTarget | null) =>
  target instanceof HTMLSelectElement && target.dataset.modeKey !== undefined
    ? target
    : undefined;

/** How long after the last touch a focused dropdown holds rows back. Focus
 * stays on it after its list closes with no pick (Escape, or the same
 * mode), and rows must not freeze until something else takes focus. */
const HOLD_MS = 15_000;
let touchedAt = 0;

/** A row's mode dropdown was just touched and still has focus in this
 * view: its list may be open, and a rebuild would close it, so rows wait
 * (see isBusy in main.ts). */
const modeSelectsBusy = () =>
  modeSelectOf(document.activeElement) !== undefined &&
  document.hasFocus() &&
  Date.now() - touchedAt < HOLD_MS;

const watchModeSelects = (
  sections: HTMLElement,
  api: { postMessage: (message: WebviewMessage) => void },
  /** Runs the row update held back while a dropdown had focus. */
  release: () => void
) => {
  // Each touch restarts the hold. A click on the dropdown is not a click on
  // its row (which opens the chat), and Alt+Up/Down there is the
  // dropdown's, not a row move: both are stopped before main.ts's own
  // listeners on `sections` see them.
  for (const type of ["focusin", "pointerdown", "click", "keydown"] as const) {
    sections.addEventListener(
      type,
      (event) => {
        if (modeSelectOf(event.target) === undefined) {
          return;
        }
        touchedAt = Date.now();
        if (type === "click" || type === "keydown") {
          event.stopPropagation();
        }
      },
      true
    );
  }
  sections.addEventListener("change", (event) => {
    const select = modeSelectOf(event.target);
    const key = select?.dataset.modeKey;
    const mode = select?.value;
    if (key !== undefined && isPermissionMode(mode)) {
      api.postMessage({ type: "setMode", key, mode });
      // Lets go of focus, so the rows can update again.
      select?.blur();
    }
  });
  sections.addEventListener("focusout", (event) => {
    if (modeSelectOf(event.target) !== undefined) {
      release();
    }
  });
};

export { modeSelectsBusy, watchModeSelects };
