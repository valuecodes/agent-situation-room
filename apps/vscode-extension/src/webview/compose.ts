import { checkMessage } from "~/core/message-text";
import type { SessionRow, WebviewMessage } from "~/view/messages";

// The state behind the rows' message boxes (see composer.ts for the box
// itself). One box is open at a time. What you type is kept per row until
// it is sent, so it survives the rebuild on every poll and a closed box;
// it lives in this page only and is never saved with the view state.
// Enter sends, Shift+Enter adds a line, Escape closes the box.

type ComposeDeps = {
  sections: HTMLElement;
  /** The host's latest rows. */
  rows: () => SessionRow[] | undefined;
  post: (message: WebviewMessage) => void;
  /** Rebuilds the rows, or once the page is no longer busy. */
  render: () => void;
};

const boxOf = (target: EventTarget | null) =>
  target instanceof HTMLTextAreaElement &&
  target.dataset.composeInput !== undefined
    ? target
    : undefined;

const createComposer = (deps: ComposeDeps) => {
  const { sections } = deps;
  /** The row whose box is open. */
  let composing: string | undefined;
  const drafts = new Map<string, string>();
  /** Why the open box's text was not sent. */
  let error: string | undefined;
  /** The next rebuild focuses the box (it was just opened). */
  let focusNext = false;
  /** An IME composition is in progress: no rebuild until it ends. */
  let ime = false;

  const close = () => {
    composing = undefined;
    error = undefined;
    ime = false;
  };

  const input = () =>
    composing === undefined
      ? undefined
      : [
          ...sections.querySelectorAll<HTMLTextAreaElement>(
            "textarea[data-compose-input]"
          ),
        ].find((node) => node.dataset.composeInput === composing);

  const rowTitle = (key: string) =>
    [...sections.querySelectorAll<HTMLElement>("li.session")]
      .find((node) => node.dataset.key === key)
      ?.querySelector<HTMLElement>("button");

  /**
   * Sends the box's text if it may be sent. The box stays open, showing
   * "Sending…" from the host's rows, until the host reports the message
   * went out (`sent`); after a failed send the text is still there.
   */
  const send = (key: string) => {
    const row = deps.rows()?.find((candidate) => candidate.key === key);
    if (row === undefined || !row.canMessage || row.sending) {
      return;
    }
    const text = drafts.get(key) ?? "";
    error = checkMessage(text);
    if (error !== undefined) {
      focusNext = true;
      deps.render();
      return;
    }
    deps.post({ type: "sendMessage", key, text });
  };

  sections.addEventListener("input", (event) => {
    const box = boxOf(event.target);
    const key = box?.dataset.composeInput;
    if (box === undefined || key === undefined) {
      return;
    }
    drafts.set(key, box.value);
    if (error !== undefined) {
      error = undefined;
      box.parentElement?.querySelector(".composer-error")?.remove();
    }
  });

  sections.addEventListener("compositionstart", (event) => {
    if (boxOf(event.target) !== undefined) {
      ime = true;
    }
  });

  sections.addEventListener("compositionend", (event) => {
    if (boxOf(event.target) !== undefined) {
      ime = false;
      deps.render();
    }
  });

  // Registered before the row reordering keys: inside the box, Alt+Up/Down
  // moves the cursor, not the row.
  sections.addEventListener("keydown", (event) => {
    const key = boxOf(event.target)?.dataset.composeInput;
    if (key === undefined) {
      return;
    }
    event.stopImmediatePropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      deps.render();
      rowTitle(key)?.focus();
      return;
    }
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.isComposing &&
      !ime
    ) {
      event.preventDefault();
      send(key);
    }
  });

  return {
    /** The open box for the row options, if any. */
    current: () =>
      composing === undefined
        ? undefined
        : { key: composing, draft: drafts.get(composing) ?? "", error },

    /**
     * Before a rebuild over `rows`: closes a box whose row is gone or can
     * no longer take a message (its draft stays). Returns what puts focus
     * and the cursor back into the rebuilt box afterwards.
     */
    beforeRender: (rows: SessionRow[]) => {
      if (
        composing !== undefined &&
        !rows.some((row) => row.key === composing && row.canMessage)
      ) {
        close();
      }
      const typing = input();
      const caret =
        typing !== undefined && document.activeElement === typing
          ? { start: typing.selectionStart, end: typing.selectionEnd }
          : undefined;
      // The box is disabled while sending, which drops its focus: a send
      // that failed hands it back, with the text still there.
      if (typing?.disabled === true) {
        focusNext ||= rows.some((row) => row.key === composing && !row.sending);
      }
      return () => {
        const box = input();
        if (box !== undefined && (caret !== undefined || focusNext)) {
          box.focus();
          const end = box.value.length;
          box.setSelectionRange(caret?.start ?? end, caret?.end ?? end);
        }
        focusNext = false;
      };
    },

    /** Handles a click on a box or a row's message button; true when it
     * was one of them. Typing or selecting in a box opens nothing. */
    click: (node: EventTarget | null): boolean => {
      if (!(node instanceof Element)) {
        return false;
      }
      const button = node.closest<HTMLButtonElement>("button");
      if (button === null || button.disabled) {
        return node.closest(".composer") !== null;
      }
      const { compose, composeSend, composeCancel } = button.dataset;
      if (composeSend !== undefined) {
        send(composeSend);
        return true;
      }
      if (compose === undefined && composeCancel === undefined) {
        return button.closest(".composer") !== null;
      }
      const opening = compose !== undefined && compose !== composing;
      close();
      if (opening) {
        composing = compose;
        focusNext = true;
      }
      deps.render();
      return true;
    },

    /** A composition is in progress: rebuilding now would break it. */
    busy: () => ime,

    /** Reads a host message: when it says a row's message went out, that
     * draft goes and its box closes. True when it was such a message. */
    received: (data: unknown): boolean => {
      const { type, key } = (data ?? {}) as { type?: unknown; key?: unknown };
      if (type !== "messageSent" || typeof key !== "string") {
        return false;
      }
      drafts.delete(key);
      if (composing === key) {
        close();
      }
      return true;
    },
  };
};

export { createComposer };
