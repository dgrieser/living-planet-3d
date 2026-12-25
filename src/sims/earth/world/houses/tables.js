/**
 * The faces and cells of all loaded houses in two texture arrays. A chunk takes some whole rows of texels, wherever there is
 * room, and gives them back when it is unloaded; only these rows are written to the graphics card.
 */
import { createLayerPool } from '../../core/layers.js';
import { CELL_TEXELS, FACES_PER_ROW, FACE_TEXELS, PAGE } from './format.js';

function createRows(renderer, { name, type, pages, perRow, values }) {
  const { texture, dispose } = createLayerPool(renderer, { name, size: PAGE, layers: pages, type, filter: 'nearest' });
  const Type = type === 'f32' ? Float32Array : Uint8Array;
  const total = pages * PAGE;
  /** taken rows, sorted: [first, count] */
  const taken = [];

  /** Where `n` rows fit (they may run over into the next page), or null. */
  function find(n) {
    let at = 0;
    for (let i = 0; i <= taken.length; i++) {
      const end = i < taken.length ? taken[i][0] : total;
      if (at + n <= end) return { at, i };
      if (i < taken.length) at = taken[i][0] + taken[i][1];
    }
    return null;
  }

  /** Writes rows that lie in one page. */
  function write(row, rows, data) {
    const { backend } = renderer;
    const layer = Math.floor(row / PAGE);
    const y = row % PAGE;
    const gpu = backend.get(texture);
    if (backend.isWebGPUBackend) {
      backend.device.queue.writeTexture(
        { texture: gpu.texture, origin: { x: 0, y, z: layer } }, data, { bytesPerRow: PAGE * 4 * data.BYTES_PER_ELEMENT, rowsPerImage: rows }, { width: PAGE, height: rows, depthOrArrayLayers: 1 },
      );
      return;
    }
    const { gl, state } = backend;
    state.bindTexture(gl.TEXTURE_2D_ARRAY, gpu.textureGPU);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, y, layer, PAGE, rows, 1, gpu.glFormat, gpu.glType, data);
    state.unbindTexture();
  }

  return {
    texture, dispose,
    /** Reserves rows for so many entries; returns the number of the first entry, or −1 when nothing fits. */
    take(entries) {
      const rows = Math.max(1, Math.ceil(entries / perRow));
      const place = find(rows);
      if (!place) return -1;
      taken.splice(place.i, 0, [place.at, rows]);
      return place.at * perRow;
    },
    put(first, data) {
      const entries = data.length / values;
      const rows = Math.max(1, Math.ceil(entries / perRow));
      const texels = new Type(rows * PAGE * 4);
      for (let r = 0; r * perRow < entries; r++) texels.set(data.subarray(r * perRow * values, Math.min(entries, (r + 1) * perRow) * values), r * PAGE * 4);
      const row = first / perRow;
      for (let r = 0; r < rows;) {
        const run = Math.min(rows - r, PAGE - ((row + r) % PAGE));
        write(row + r, run, texels.subarray(r * PAGE * 4, (r + run) * PAGE * 4));
        r += run;
      }
    },
    free(first) {
      const i = taken.findIndex(([at]) => at === first / perRow);
      if (i >= 0) taken.splice(i, 1);
    },
  };
}

/** @param {{ faces: number, cells: number }} pages of each table */
export function createHouseTables(renderer, pages) {
  const faces = createRows(renderer, { name: 'house faces', type: 'f32', pages: pages.faces, perRow: FACES_PER_ROW, values: FACE_TEXELS * 4 });
  const cells = createRows(renderer, { name: 'house openings', type: 'u8', pages: pages.cells, perRow: PAGE / CELL_TEXELS, values: CELL_TEXELS * 4 });
  return {
    faces: faces.texture,
    cells: cells.texture,
    /** Stores the tables of a chunk; returns its place { face, cell } or null when there is no room. */
    add(faceData, cellData) {
      const face = faces.take(faceData.length / (FACE_TEXELS * 4));
      if (face < 0) return null;
      const cell = cells.take(cellData.length / (CELL_TEXELS * 4));
      if (cell < 0) {
        faces.free(face);
        return null;
      }
      // the fifth number of a face is its first cell
      for (let i = 4; i < faceData.length; i += FACE_TEXELS * 4) if (faceData[i] >= 0) faceData[i] += cell;
      faces.put(face, faceData);
      cells.put(cell, cellData);
      return { face, cell };
    },
    remove(place) {
      faces.free(place.face);
      cells.free(place.cell);
    },
    dispose() {
      faces.dispose();
      cells.dispose();
    },
  };
}
