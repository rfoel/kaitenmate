import { defineConfig } from 'vite';
import { AGENT_GUIDE, LLMS_TXT, NOT_THE_WEBSOCKET } from './server/agent-guide';

// Endereço público do site (ex.: SITE_URL=https://kaitenmate.com npm run build).
// Usado nas tags de SEO e na prévia de compartilhamento, que exigem URL absoluta.
const SITE_URL = (process.env.SITE_URL ?? '').replace(/\/$/, '');

// Porta de entrada para agentes de IA que chegam pelo site (llmstxt.org): o mesmo texto que a API serve,
// gerado a partir de server/agent-guide.ts para não desatualizar.
const AGENT_FILES: Record<string, string> = { '/llms.txt': LLMS_TXT, '/llms-full.txt': AGENT_GUIDE };

export default defineConfig({
  plugins: [
    {
      name: 'site-url',
      transformIndexHtml: (html) => html.replaceAll('%SITE_URL%', SITE_URL).replaceAll('%AGENT_NOTE%', NOT_THE_WEBSOCKET),
    },
    {
      name: 'llms-txt',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const body = AGENT_FILES[req.url?.split('?')[0] ?? ''];
          if (!body) return next();
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.end(body);
        });
      },
      generateBundle() {
        for (const [path, source] of Object.entries(AGENT_FILES)) {
          this.emitFile({ type: 'asset', fileName: path.slice(1), source });
        }
      },
    },
  ],
  server: {
    watch: { ignored: ['**/.sst/**'] },
    // em desenvolvimento o servidor online roda à parte (npm run dev sobe os dois)
    proxy: { '/ws': { target: 'ws://localhost:8787', ws: true } },
  },
});
