/**
 * How a house is stored: shared by the worker that builds the geometry and the shaders that draw it.
 *
 * Shell: one mesh per chunk with all walls and roofs. Vertices carry position, (u, v) in metres on the surface and the number of
 * their *face*; a face is a row in a table with its material and its grid of cells (bays × storeys), a cell says which opening –
 * window, door, shop front … – sits in it. The shader draws the openings with depth, so they look the same from every distance
 * and cost no triangles.
 * Details: gutters, chimneys, sills, balconies … real geometry with a colour per vertex, only near the camera.
 */
export const CHUNK = 1024;

/** Tables are pages of PAGE² texels. */
export const PAGE = 256;
export const FACE_TEXELS = 3;
export const FACES_PER_ROW = Math.floor(PAGE / FACE_TEXELS);
export const FACES_PER_PAGE = FACES_PER_ROW * PAGE;
export const CELL_TEXELS = 2;
export const CELLS_PER_PAGE = (PAGE * PAGE) / CELL_TEXELS;

export const OPENING = Object.freeze({
  none: 0, window: 1, door: 2, garage: 3, gate: 4, shop: 5, french: 6, strip: 7, church: 8, roller: 9, round: 10, glass: 11, skylight: 12, solar: 13,
});
/** Units of the bytes of a cell (m). */
export const UNIT = Object.freeze({ halfWidth: 0.02, height: 0.025, shift: 0.02, sill: 0.02 });

/** jambs: the sides and the lintel of the openings are painted white; stripes: every other brick of the lintel is left dark */
export const FACE_FLAG = Object.freeze({ timber: 1, quoins: 2, belt: 4, jambs: 8, stripes: 16 });

/** Paint of frames and doors, sRGB. */
export const FRAMES = ['#e9e9e4', '#5b3a24', '#33373a', '#2f5a3c', '#2d4f77', '#8c2f26', '#9a9d9c', '#ded6bd'];
export const DOORS = ['#e4e4df', '#4a2d1c', '#2e3234', '#23503a', '#27466b', '#7d2620', '#8b8f90', '#8a5a33'];

/**
 * Pictures in the layer 'doors' (four columns, two rows) by the paint of the leaf (index into DOORS): one leaf, two leaves.
 * 0 blue · 1 brown · 2 blue, two leaves · 3 white, glazed · 4 black, two leaves · 5 oak, glazed · 6 green · 7 green, two leaves
 */
export const DOOR_PICTURES = Object.freeze({ single: [3, 1, 4, 6, 0, 1, 4, 5], double: [3, 4, 4, 7, 2, 4, 4, 4] });

/** Surfaces of the details besides the scanned layers (which count from 0). */
export const FINISH = Object.freeze({ matt: 40, metal: 41, glass: 42, gloss: 43, cloth: 44, lamp: 45, sign: 46, text: 47 });

/** Edge length (m) of the squares in which the two levels of detail are built. */
export const DETAIL_CELL = Object.freeze({ middle: 512, near: 128 });

/** What the shops of the two towns call themselves; only the first two columns may be assigned at random. */
export const SIGNS = Object.freeze({
  luebbecke: ['Bäckerei', 'Apotheke', 'Blumen', 'Optik', 'Friseur', 'Buchhandlung', 'Café am Markt', 'Schuhhaus', 'Reisebüro', 'Uhren · Schmuck', 'Mode', 'Fleischerei', 'Eiscafé', 'Drogerie', 'Weinhandlung', 'Schreibwaren', 'Fahrräder', 'Haushaltswaren', 'Gasthaus', 'Goldschmiede', 'Änderungsschneiderei', 'Teehaus', 'Raumausstatter', 'Spielwaren', 'Hörakustik', 'Konditorei', 'Kosmetik', 'Lederwaren', 'Restaurant', 'Fotostudio', 'Antiquitäten', 'Second Hand'],
  fanoe: ['Bageri', 'Købmand', 'Café', 'Kro', 'Galleri', 'Blomster', 'Cykler', 'Fiskehus', 'Antik', 'Isbar', 'Boghandel', 'Keramik', 'Garn & Uld', 'Slagter', 'Vinhandel', 'Rav & Smykker', 'Restaurant', 'Tøj', 'Ismejeri', 'Frisør', 'Turistinformation', 'Bolcher', 'Grill', 'Legetøj', 'Smørrebrød', 'Bistro', 'Apotek', 'Røgeri', 'Vandrerhjem', 'Kaffebar', 'Tehus', 'Strandhus', 'ny form', 'SPAR', 'SuperBrugsen'],
});
export const SIGN_ROWS = 16;
