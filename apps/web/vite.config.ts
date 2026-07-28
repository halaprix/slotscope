import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // Relative asset paths keep the static build host-neutral (plan T14).
  base: './',
  worker: {
    // The compiler worker is a classic worker so it can importScripts the
    // 9MB soljson asset instead of funneling it through the CJS-ESM
    // transform (which loses cwrap). Decision recorded in ADR 0001.
    format: 'iife',
  },
});
