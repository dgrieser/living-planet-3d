/** Line icons only this simulation needs, in the style of ICONS in lib/ui.js (24 grid, stroked with currentColor). */
import { createIcon } from '../../../lib/ui.js';

const PATHS = {
  drive: '<path d="M4 10l2-6h12l2 6 2 2v7h-3v-2H5v2H2v-7l2-2h16M6 13h2m8 0h2"/>',
  ahead: '<path d="M4 21l4-18m8 0 4 18M12 5v3m0 4v6"/>',
  left: '<path d="M15 5l-7 7 7 7"/>',
  right: '<path d="M9 5l7 7-7 7"/>',
  gas: '<path d="M5 15l7-7 7 7"/>',
  brake: '<path d="M5 9l7 7 7-7"/>',
  jump: '<circle cx="12" cy="4" r="1.7"/><path d="m4 5 3 3 5-.2 4.5-1.6L19 2m-7 5.8-1 5.1-3.5 3.6L4 14m7-1.1 5-1.4 2.5 4.5M7 21h10"/>',
  sound: '<path d="M3 9h4l5-4v14l-5-4H3zM16 8q4 4 0 8m3-11q7 7 0 14"/>',
  mute: '<path d="M3 9h4l5-4v14l-5-4H3zM16 9l6 6m-6 0 6-6"/>',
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
