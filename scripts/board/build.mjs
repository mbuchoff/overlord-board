// Build the page into web/dist, which the stable board serves.
import { build } from 'vite';
import { pageConfig } from './vite-config.mjs';

await build({ ...pageConfig, logLevel: 'warn', build: { outDir: 'dist', emptyOutDir: true } });
