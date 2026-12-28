// How Vite treats the page, for the dev board and for builds alike. No
// vite.config file: Vite would write a temporary copy of it beside itself,
// which `node --watch` would take for a change to the server.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export const web = path.join(path.dirname(fileURLToPath(import.meta.url)), 'web');

// The page is styled with Tailwind and shadcn/ui's components
// (web/src/components/ui), which import each other as "@/...".
export const pageConfig = {
  configFile: false,
  root: web,
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.join(web, 'src') } },
  clearScreen: false,
};
