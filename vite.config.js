import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    port: 5173,
    open: false,
    // hundreds of baked data files: a running bake must not reload the page for each of them
    watch: { ignored: ['**/public/earth/**', '**/tools/earth-pipeline/**'] },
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
