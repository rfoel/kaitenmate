import { defineConfig } from 'vite';

// Endereço público do site (ex.: SITE_URL=https://kaitenmate.com npm run build).
// Usado nas tags de SEO e na prévia de compartilhamento, que exigem URL absoluta.
const SITE_URL = (process.env.SITE_URL ?? '').replace(/\/$/, '');

export default defineConfig({
  plugins: [
    {
      name: 'site-url',
      transformIndexHtml: (html) => html.replaceAll('%SITE_URL%', SITE_URL),
    },
  ],
  server: {
    watch: { ignored: ['**/.sst/**'] },
    // em desenvolvimento o servidor online roda à parte (npm run dev sobe os dois)
    proxy: { '/ws': { target: 'ws://localhost:8787', ws: true } },
  },
});
