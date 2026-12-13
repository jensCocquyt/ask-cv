
export const LINK = /https:\/\/[^\s<>"'`]+/g;
/** A longer message is a pasted text. */
const MAX_LINK_MESSAGE = 500;

export function isLinkMessage(message: string): boolean {
  return message.replace(LINK, '').trim().length <= MAX_LINK_MESSAGE;
}

export function isLinkQuestion(message: string): boolean {
  return (message.match(LINK) ?? []).length > 0 && isLinkMessage(message);
}

/** As matched, or without the punctuation that ends a sentence. */
export function isLinkIn(text: string, url: string): boolean {
  return (text.match(LINK) ?? []).some((link) => {
    if (link === url) return true;
    if (!link.startsWith(url)) return false;
    for (const c of link.slice(url.length)) if (!'.,;:!?)]'.includes(c)) return false;
    return true;
  });
}

/** Else the visitor's own link on the same host: the model easily copies a long link wrong. */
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
