// Counts visits with GoatCounter, which uses no cookies and does not follow anyone around.
// Only what is written here is sent: never a name, a game or a share link.

const CODE = 'findmyblunder'; // the first part of yourcode.goatcounter.com; nothing is counted while this is empty

export const counting = CODE !== '';

/** The address that counts one `path`: a page if it starts with a slash, and otherwise something a visitor did. */
export function countUrl(code, path, from = '') {
  const query = new URLSearchParams({ p: path, rnd: Math.random().toString(36).slice(2) });
  if (!path.startsWith('/')) query.set('e', 'true');
  if (from) query.set('r', from);
  return `https://${code}.goatcounter.com/count?${query}`;
}

/** Counts a visit or an action. Copies of the site on someone's own computer count nothing. */
export function count(path) {
  if (!counting || ['localhost', '127.0.0.1'].includes(location.hostname)) return;
  const from = path.startsWith('/') && document.referrer && new URL(document.referrer).origin !== location.origin ? document.referrer : '';
  new Image().src = countUrl(CODE, path, from);
}
