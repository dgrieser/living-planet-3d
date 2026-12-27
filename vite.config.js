import { fileURLToPath } from 'node:url';
import { createReadStream } from 'node:fs';
import { defineConfig } from 'vite';

/** local reference material, not part of the app: not watched and, with `--host`, not handed out to the network */
const REF = `${fileURLToPath(new URL('./ref', import.meta.url))}/**`;

/** Only local, derived tiles. Never expose the flight directory (even on vite --host). */
function localSurvey(server) {
  const allowed = /^(?:(?:objects|ground)\.json|(?:buildings|trees)\/-?\d+_-?\d+\.bin\.gz|atlas\/-?\d+_-?\d+_\d+\.webp|ground\/\d+_\d+_\d+\.webp)$/;
  server.middlewares.use('/__fanoe/', (req, res) => {
    const path = req.url.slice(1).split('?')[0];
    const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
      && /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(req.headers.host)
      && (!req.headers.origin || req.headers.origin === `http://${req.headers.host}` || req.headers.origin === `https://${req.headers.host}`);
    const manifest = path === 'objects.json' || path === 'ground.json';
    const missing = () => {
      res.statusCode = manifest ? 204 : 404;
      res.end();
    };
    if (!local || !allowed.test(path) || req.method !== 'GET') return missing();
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Cache-Control', 'private, no-cache');
    res.setHeader('Content-Type', manifest ? 'application/json' : path.endsWith('.webp') ? 'image/webp' : 'application/octet-stream');
    const file = createReadStream(new URL(`./ref/skraafoto/baked/${path}`, import.meta.url));
    file.on('error', missing);
    res.on('close', () => file.destroy());
    file.pipe(res);
  });
}

export default defineConfig({
  base: './',
  plugins: [{ name: 'local-fanoe', configureServer: localSurvey }],
  server: {
    port: 5173,
    open: false,
    // hundreds of baked data files: a running bake must not reload the page for each of them
    watch: { ignored: ['**/public/earth/**', '**/tools/earth-pipeline/**', REF] },
    // this list replaces Vite's own, so its entries are repeated here
    fs: { deny: ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**', REF] },
  },
  build: {
    target: 'es2020',
    sourcemap: false,
    // Three.js is lazy-loaded with the first simulation and is ~600 kB minified. The Living Earth loads
    // three's WebGPU build (~800 kB) only with its own route – as a separate library chunk, so the
    // simulation's own code stays small and cacheable on its own.
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        manualChunks(id) {
          // the part both builds share: without a chunk of its own it would land in the WebGPU one, and every simulation would load that
          if (id.includes('node_modules/three/build/three.core')) return 'three-core';
          if (id.includes('node_modules/three/build/three.webgpu') || id.includes('node_modules/three/build/three.tsl')) return 'three-webgpu';
          return undefined;
        },
      },
    },
  },
});
