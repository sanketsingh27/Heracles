import { fileURLToPath } from 'node:url';
import { cloudflare } from '@cloudflare/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const statePath = process.env.HERACLES_LOCAL_STATE;

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    cloudflare({
      viteEnvironment: { name: 'worker' },
      persistState: statePath ? { path: statePath } : undefined,
    }),
  ],
  resolve: { alias: { '@': fileURLToPath(new URL('.', import.meta.url)) } },
});
