// A message typed into a row's message box: checked the same way in the
// webview (to say what is wrong) and in the host (before it is sent). It is
// conversation content: passed to the CLI only, never stored or logged.

const MAX_MESSAGE_LENGTH = 10_000;

/** Why the text cannot be sent, or undefined when it can. */
const checkMessage = (text: string): string | undefined => {
  if (text.trim().length === 0) {
    return "Type a message.";
  }
  if (text.length > MAX_MESSAGE_LENGTH) {
    return `At most ${MAX_MESSAGE_LENGTH.toLocaleString("en-US")} characters.`;
  }
  // A process argument cannot hold one: the send would fail.
  if (text.includes("\0")) {
    return "Remove the NUL character.";
  }
  return undefined;
};

export { checkMessage, MAX_MESSAGE_LENGTH };
