export const STAND_IN_TITLE = "Untitled Note";

/** The name a note is saved under for whatever is in the title box. */
export function savedTitle(typed: string): string {
  return typed.trim() || STAND_IN_TITLE;
}

/**
 * True when a title coming back from storage is only the app's own save of the
 * title box. The box must then be left alone, so an emptied title stays empty
 * and a space typed a moment ago is not removed.
 */
export function isOwnTitle(incoming: string, typed: string): boolean {
  return incoming === typed || incoming === savedTitle(typed);
}
