// Finished reviews, kept in this browser only.

import { storage } from './ui/dom.js';

const INDEX = 'postmortem.reviews';
const KEEP = 40;
const keyOf = (id) => `postmortem.review.${id}`;

/** A short, stable id for a game, so reviewing it twice finds the first result. */
export function gameId(game) {
  const text = [game.white.name, game.black.name, game.headers.Date, game.startFen, ...game.plies.map((p) => p.lan)].join('|');
  let [a, b] = [0x811c9dc5, 0x1b873593];
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193);
    b = Math.imul(b ^ text.charCodeAt(i), 0x85ebca6b);
  }
  return [a, b].map((n) => (n >>> 0).toString(36)).join('');
}

export const listReviews = () => storage.get(INDEX, []);
export const loadReview = (id) => storage.get(keyOf(id));

function remove(ids) {
  for (const id of ids) {
    try {
      localStorage.removeItem(keyOf(id));
    } catch { /* storage unavailable: nothing to remove */ }
  }
}

/** Saves a review, dropping the oldest ones if there is no room. */
export function saveReview(entry, record) {
  let index = [{ ...entry, saved: Date.now() }, ...listReviews().filter((r) => r.id !== entry.id)];
  remove(index.slice(KEEP).map((r) => r.id));
  index = index.slice(0, KEEP);
  let stored = storage.set(keyOf(entry.id), record);
  while (!stored && index.length > 1) {
    remove([index.pop().id]);
    stored = storage.set(keyOf(entry.id), record);
  }
  // Without room even for this one, there is nothing to list.
  storage.set(INDEX, stored ? index : []);
}

/** Corrects a review's accuracy in the list, in case an earlier version of the site worked it out. */
export function relistReview(id, accuracy) {
  storage.set(INDEX, listReviews().map((r) => (r.id === id ? { ...r, accuracy } : r)));
}

export function deleteReview(id) {
  remove([id]);
  storage.set(INDEX, listReviews().filter((r) => r.id !== id));
}
