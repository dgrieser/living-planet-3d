/** Line icons only this simulation needs, in the style of ICONS in lib/ui.js (24 grid, stroked with currentColor). */
import { createIcon } from '../../../lib/ui.js';

const PATHS = {
  walk: '<circle cx="13" cy="4.2" r="1.7"/><path d="m8.2 21 2.6-6.2L13.6 17l1 4"/><path d="M10.8 14.8 12 8.6l-3.6 1.8-.9 3.2"/><path d="m12 8.6 2.4 3 3 .8"/>',
  fly: '<path d="M3 14.5c3.2-4.6 6.4-5 9 0 2.6-5 5.8-4.6 9 0"/><path d="M12 14.5v1.5"/>',
  needle: '<path d="M12 2.6 15.6 12H8.4Z" fill="#ff7a68" stroke="none"/><path d="M12 21.4 15.6 12H8.4Z" fill="currentColor" fill-opacity="0.75" stroke="none"/>',
  share: '<path d="M9.7 14.3a3.8 3.8 0 0 0 5.4 0l3.7-3.7a3.8 3.8 0 1 0-5.4-5.4l-1.3 1.3"/><path d="M14.3 9.7a3.8 3.8 0 0 0-5.4 0l-3.7 3.7a3.8 3.8 0 1 0 5.4 5.4l1.3-1.3"/>',
  plus: '<path d="M12 5.5v13M5.5 12h13"/>',
  minus: '<path d="M5.5 12h13"/>',
};

export function earthIcon(name, className) {
  const svg = createIcon(name, className);
  svg.innerHTML = PATHS[name];
  return svg;
}
