// The round marks for move ratings, drawn on a 24-unit grid.

import { RATINGS } from '../report.js';
import { el } from './dom.js';

const bang = (x) => `M${x} 6.3v6.6M${x} 17.4v.01`;
const query = (x) => `M${x - 2.5} 8.7a2.5 2.5 0 1 1 4.1 1.9c-1 .8-1.6 1.3-1.6 2.5M${x} 17.4v.01`;
const SHAPES = {
  brilliant: { stroke: bang(9.2) + bang(14.8) },
  great: { stroke: bang(12) },
  best: { fill: 'M12 5.2l2.1 4.4 4.8.6-3.5 3.3.9 4.8-4.3-2.4-4.3 2.4.9-4.8-3.5-3.3 4.8-.6z' },
  excellent: { stroke: 'M5.8 12.6l3 3 5.4-7M12.2 15.2l.6.5 5.4-7' },
  good: { stroke: 'M7.4 12.6l3.2 3.2 6-7.4' },
  book: { fill: 'M6 7.2c2-.8 4-.6 5.4.5v9.6C10 16.3 8 16.1 6 16.8zM18 7.2c-2-.8-4-.6-5.4.5v9.6c1.4-1 3.4-1.2 5.4-.5z' },
  tricky: { stroke: bang(8.4) + query(14.6) },
  inaccuracy: { stroke: query(9) + bang(15.8) },
  mistake: { stroke: query(12) },
  miss: { stroke: 'M8.2 8.2l7.6 7.6M15.8 8.2l-7.6 7.6' },
  blunder: { stroke: query(8.2) + query(15.4) },
  forced: { stroke: 'M7 12h9.5M13 8.3l3.7 3.7-3.7 3.7' },
};

/** The badge for a rating. Decorative by default; pass `label` when nothing beside it names the rating. */
export function badge(rating, { label = false } = {}) {
  const { stroke, fill } = SHAPES[rating];
  return el('svg:svg', {
    class: `badge ${rating}`, viewBox: '0 0 24 24',
    ...(label ? { role: 'img', 'aria-label': RATINGS[rating].label } : { 'aria-hidden': 'true' }),
  },
    el('svg:circle', { cx: 12, cy: 12, r: 11 }),
    el('svg:path', stroke ? { d: stroke, class: 'stroke' } : { d: fill, class: 'solid' }));
}
