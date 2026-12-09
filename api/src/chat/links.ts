// Links in a visitor's message. Shared by the API, which reads a job link, and the chat panel, which says so while it waits.

export const LINK = /https:\/\/[^\s<>"'`]+/g;
/** Room for a question around a link ("Would Jens fit this job?"): a longer message is a pasted text. */
const MAX_LINK_MESSAGE = 500;

/** A short message around a link, so the link is the visitor's own. */
export function isLinkMessage(message: string): boolean {
  return message.replace(LINK, '').trim().length <= MAX_LINK_MESSAGE;
}

/** A message whose link the API reads: it has one, and it isn't a pasted text. */
export function isLinkQuestion(message: string): boolean {
  return (message.match(LINK) ?? []).length > 0 && isLinkMessage(message);
}
