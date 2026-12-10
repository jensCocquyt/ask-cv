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

/** True when the visitor wrote this exact link: as matched, or without punctuation after it that ends a sentence. */
export function isLinkIn(text: string, url: string): boolean {
  return (text.match(LINK) ?? []).some((link) => {
    if (link === url) return true;
    if (!link.startsWith(url)) return false;
    for (const c of link.slice(url.length)) if (!'.,;:!?)]'.includes(c)) return false;
    return true;
  });
}

/**
 * The link to read: the model's copy when the visitor wrote it exactly. Else, when the visitor wrote one link on the same
 * host, theirs: a long link (LinkedIn's tracking query) is easy to copy wrong, by a decoded %2B or a dropped part.
 */
export function visitorLink(text: string, url: string): string | null {
  if (isLinkIn(text, url)) return url;
  const links = text.match(LINK) ?? [];
  if (links.length !== 1) return null;
  const own = links[0].replace(/[.,;:!?)\]]+$/, '');
  return hostOf(own) !== null && hostOf(own) === hostOf(url) ? own : null;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}
