import * as THREE from 'three/webgpu';
import { atlasUV } from './trim.js';

// Cross-car section. The visor grows out of the scuttle, with a rolled
// leading edge and a shadowed return over the two separate displays.
function fascia(p, screen) {
  const { surface, box, at, shell, rubber, black, piano } = p;
  const section = new THREE.SplineCurve([
    [-538, -723], [-558, -515], [-573, -432], [-622, -381],
    [-741, -354], [-907, -349], [-1205, -340], [-1306, -326],
  ].map(([z, y]) => new THREE.Vector2(z, y)));
  // Vertex shading for the permanent occlusion below the visor and
  // around the vents, without a second shadow pass for the interior.
  const fascia = shell.clone();
  fascia.vertexColors = true;
  const skin = surface(fascia, 84, 48, (u, v) => {
    const { x: z, y } = section.getPoint(v);
    const edge = (2 * u - 1) ** 2;
    return [1660 * (u - 0.5), y - 16 * edge, z - 47 * edge];
  }, 8);
  const position = skin.geometry.attributes.position;
  const colors = new THREE.BufferAttribute(new Float32Array(position.count * 3), 3);
  for (let i = 0; i < position.count; i++) {
    const x = Math.abs(position.getX(i));
    const y = position.getY(i);
    const z = position.getZ(i);
    const shade = THREE.MathUtils.smoothstep;
    const cowl = (1 - shade(x, 355, 545)) * (1 - shade(z, -791, -628));
    const vent = Math.hypot(x / 209, (y + 449) / 58);
    const light = (1 - cowl * 0.79) * (0.32 + 0.68 * shade(vent, 0.8, 1.32)) * (1 - 0.63 * shade(x, 610, 806));
    colors.setXYZ(i, light, light, light);
  }
  skin.geometry.setAttribute('color', colors);
  box(black, 0, -747, -820, 1630, 562, 530, 78);
  const arch = (u, v, underside) => {
    const x = 2 * u - 1;
    const edge = THREE.MathUtils.smoothstep(Math.abs(x), 0.52, 1);
    const t = Math.sin(v * Math.PI / 2);
    return [502 * x, -192 - 25 * x * x - 157 * edge - 161 * t * t + (underside ? -23 : 0),
      -744 + 26 * edge - 436 * t];
  };
  surface(shell, 56, 16, (u, v) => arch(u, v, false), 5);
  surface(black, 48, 4, (u, v) => arch(1 - u, v, true));
  surface(shell, 56, 9, (u, v) => {
    const [x, y, z] = arch(u, 0, false);
    return [x, y - 11.5 * (1 + Math.cos(Math.PI * v)), z + 14 * Math.sin(Math.PI * v)];
  }, 5);

  const binnacle = at(0, -302, -854, -0.2);
  // Swept returns from the sides of the displays into the leading lip.
  surface(black, 16, 1, (u, v) => [572 * (u - 0.5), -366 + 143 * v, -864 - 22 * v]);
  for (const side of [-1, 1]) {
    surface(rubber, 24, 8, (u, v) => {
      const t = side > 0 ? u : 1 - u;
      const x = 274 + 206 * t - 19 * (1 - v) * Math.sin(t * Math.PI);
      const [, y] = arch(0.5 + x / 1004, 0, false);
      return [side * x, -362 + v * (y + 348), -843 + 126 * Math.sqrt(t) - v * 32];
    });
  }
  binnacle.box(piano, -93, 12, 0, 380, 88, 14, 6);
  binnacle.box(rubber, 187, -4, 0, 180, 110, 14, 6);
  for (const [x, y, w, h, start, span, rows] of [[-93, 12, 354, 65, 0, 690, 128], [187, -4, 170, 102, 704, 320, 192]]) {
    const plane = new THREE.PlaneGeometry(w, h);
    plane.setAttribute('uv', atlasUV(start, 0, span, rows, 1024, 192));
    binnacle.add(plane, screen, x, y, 7.5);
  }
  // Recessed storage lid and its lips below the main TFT.
  box(rubber, -91, -353, -794, 378, 25, 135, 9, 0.08);
  box(shell, -91, -348, -794, 367, 19, 130, 9, 0.08);
  box(black, -91, -340, -776, 343, 2.5, 4, 1, 0.08);
  box(p.leather, -91, -341, -737, 355, 4, 9, 2);
  box(rubber, -91, -347, -731, 360, 3, 5);
  p.pipe(p.leather, 8, [[67, -343, -743], [66, -330, -755], [64, -328, -778]]);
  box(piano, 466, -555, -558, 589, 23, 31, 10, 0, 0.071, 0.045);
  box(rubber, 487, -641, -574, 541, 165, 72, 29, 0, 0.071, 0.045);
  box(black, 488, -621, -548, 158, 16, 18, 8, 0, 0.071, 0.045);
  box(piano, 488, -616, -546, 150, 8, 16, 4, 0, 0.071, 0.045);
}

function vents(p, wide) {
  const { plate, disc, box, black, chrome, silver, piano, rubber, label } = p;
  const span = wide ? 204 : 73;
  const frame = [[-span, 28], [-span * 0.63, 45], [0, 49], [span * 0.63, 45], [span, 28],
    [span - 4, -27], [span * 0.65, -44], [-span * 0.65, -44], [-span + 4, -27]];
  plate(silver, frame, 26, 6, 13, 4);
  plate(piano, frame, 26, 9, 8, 3);
  for (const side of wide ? [-1, 1] : [1]) {
    const x = wide ? side * 91 : -15;
    const width = wide ? 136 : 86;
    const half = width / 2;
    plate(black, [[x - half, 31], [x + half, 31], [x + half - 7, -34], [x - half + 7, -34]], 16, 10.5, 4);
    for (let i = -2; i <= 2; i++) {
      box(rubber, x, 12 * i, 12, width - i * i * 4, 2.8, 7, 1, -0.17);
      box(piano, x, 12 * i + 0.8, 15.4, width - i * i * 4, 0.96, 1.3, 0);
      box(rubber, x + 17 * i, 0, 11.2, 1.7, 56, 1, 0);
    }
    box(chrome, x, 1, 16, 29, 6, 9, 3);
    box(black, x, 0, 20, 19, 1, 1.4, 0);
    const roll = side * (span - 23);
    disc(rubber, roll, 0, 10, 15, 7);
    for (const i of [-1, 0, 1]) box(silver, roll, i * 5, 14, 5 + i, 2, 1, 0);
  }
  if (!wide) return;
  plate(silver, [[-14, 32], [14, 32], [9, -28], [-9, -28]], 6, 14, 7, 2);
  box(black, 0, -2, 16, 23, 1, 2, 0);
  box(chrome, 0, -26, 15, 12, 1.5, 2, 0);
  label('△', 0, 15, 16, 45, 24, '#ff634a');
  label('▣', 0, -14, 16, 25, 12);
}

function radio(p) {
  const { plate, box, disc, label, black, chrome, silver, rubber, piano } = p;
  plate(piano, [[-165, 45], [165, 45], [113, -136], [-113, -136]], 26, 6, 34, 6);
  plate(silver, [[-121, 34], [121, 34], [99, -32], [-99, -32]], 19, 13, 9, 3);
  box(black, 0, 20, 13, 164, 3, 4, 1);
  disc(black, 99, 20, 14, 5, 4);
  box(black, 0, -9, 13, 172, 37, 6, 3);
  const keys = ['RADIO', '◀', '–', '+', '▶', 'MEDIA'];
  for (let i = 0; i < 6; i++) {
    const x = 23 * (i - 2.5) + (i < 3 ? -15 : 15);
    for (const y of [0, -17]) {
      box(rubber, x, y, 16, 22, 16, 4);
      label(y ? keys[i] : String(i + 1), x, y, 18.5, y ? 19 : 14, 8);
    }
  }
  disc(chrome, 0, -8, 18, 18, 12);
  disc(rubber, 0, -8, 23, 16, 8);
  label('⏻', 0, -8, 27.5, 22, 12);
  // Lower climate panel with two temperature rockers.
  plate(silver, [[-111, -55], [111, -55], [97, -112], [-97, -112]], 19, 11, 6, 3);
  plate(black, [[-110, -55], [110, -55], [96, -111], [-96, -111]], 19, 13, 4);
  plate(silver, [[-70, -68], [70, -68], [58, -91], [-58, -91]], 7, 17, 7, 2);
  box(black, 0, -77, 17, 111, 12, 4);
  box(piano, 0, -77, 19, 105, 8, 2, 1);
  for (const x of [-88, 88]) {
    disc(rubber, x, -81, 15, 14, 9);
    box(chrome, x, -80, 20, 25, 4, 6);
    label('+', x, -73, 20, 16, 9, '#fa604b');
    label('−', x, -89, 20, 16, 9, '#52baff');
  }
  label('A/C     −     AUTO     +     OFF', 0, -102, 16, 121, 10);
  disc(chrome, -184, -12, 3, 24, 26);
  disc(black, -184, -12, 15, 21, 6);
  label('START', -184, -9, 19, 32, 9, '#77dbff');
  label('STOP', -184, -16, 19, 30, 9, '#77dbff');
}

function selector(p) {
  const { box, at, plate, black, leather, red, silver, piano, chrome, rubber, surface } = p;
  box(leather, 0, 0, -60, 308, 387, 114, 38);
  box(black, 0, 121, -5, 204, 74, 31, 11);
  box(piano, 84, 121, 11, 39, 39, 12, 6);
  box(red, 84, 125, 18, 25, 3, 1, 0);
  p.label('(P)', 84, 112, 18, 19, 9);
  // Power sockets and a braided lead in the tray.
  for (const x of [-52, -13]) {
    p.disc(chrome, x, 126, 11, 12, 6);
    p.disc(black, x, 126, 15, 10, 4);
  }
  box(p.liner, -52, 126, 21, 13, 9, 17);
  p.pipe(p.liner, 1.8, [[-52, 126, 29], [-71, 108, 27], [-55, 96, 25], [47, 98, 24], [102, 80, 14], [131, 48, -11]]);
  plate(silver, [[-105, 78], [105, 78], [90, -127], [-90, -127]], 39, 8, 9, 4);
  plate(black, [[-98, 71], [98, 71], [83, -120], [-83, -120]], 35, 10, 8, 3);
  surface(leather, 48, 14, (u, v) => {
    const a = -u * Math.PI * 2;
    const r = 78 - v * 54 + Math.cos(7 * a + v * 2) * 5 + Math.sin(17 * v + 3 * a) * 3;
    return [Math.sin(a) * r, Math.cos(a) * r - 19 + 27 * v, 8 + 89 * v];
  }, 2);
  const lever = at(0, 13, 112, 0.32);
  lever.box(chrome, 0, 0, -14, 50, 50, 16, 7);
  lever.box(leather, 0, 0, 14, 62, 82, 61, 25);
  lever.plate(silver, [[-24, 35], [24, 35], [17, -33], [-17, -33]], 18, 46, 10, 4);
  lever.box(rubber, 2, 0, 46, 1, 36, 1, 0);
  for (const [i, gear] of ['P', 'R', 'N', 'D'].entries()) {
    lever.label(gear, 9, 15 - i * 10, 46.5, 18, 10, '#292524');
  }
  lever.label('−', -7, 4, 46.5, 18, 10, '#292524');
  lever.label('+', -7, -13, 46.5, 18, 10, '#292524');
  box(rubber, -120, 115, 0, 29, 51, 17, 5);
}

export function dashboard(p, screen) {
  fascia(p, screen);
  vents(p.at(0, -449, -560, -0.29), true);
  for (const side of [-1, 1]) vents(p.at(side * 644, -445, -585, -0.16, -side * 0.08), false);
  radio(p.at(0, -560, -526, -0.21));
  selector(p.at(0, -721, -354, -1.32));
}
