import { defineConfig } from 'vite';
import { AGENT_GUIDE, LLMS_TXT, NOT_THE_WEBSOCKET } from './server/agent-guide';
import { blogFiles, loadPosts, renderSitemap } from './blog/site';
import { ENTRIES } from './src/changelog';

// Endereço público do site (ex.: SITE_URL=https://kaitenmate.com pnpm build).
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
    {
      // blog/site.ts: posts em Markdown → páginas estáticas em /blog/ (no dev, renderizadas a cada pedido,
      // com os rascunhos)
      name: 'blog',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const url = req.url?.split('?')[0] ?? '';
          if (!url.startsWith('/blog')) return next();
          const files = blogFiles(loadPosts(true));
          const key = url.slice(1).replace(/\/$/, '');
          const body = files[key] ?? files[`${key}/index.html`];
          if (!body) return next();
          res.setHeader('Content-Type', key.endsWith('.xml') ? 'application/rss+xml; charset=utf-8' : 'text/html; charset=utf-8');
          res.end(body);
        });
      },
      generateBundle() {
        const posts = loadPosts();
        // um link do changelog para um post que não existe (ou ainda é rascunho) quebra o build
        for (const r of ENTRIES)
          if (r.post && !posts.some((p) => p.slug === r.post))
            this.error(`src/changelog.ts: a versão ${r.version} aponta para o post "${r.post}", que não existe em blog/posts/ ou é rascunho`);
        for (const [fileName, source] of Object.entries(blogFiles(posts, SITE_URL))) this.emitFile({ type: 'asset', fileName, source });
        // o sitemap exige endereços absolutos: sem SITE_URL (build local), fica de fora
        if (SITE_URL) this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: renderSitemap(posts, SITE_URL) });
      },
    },
  ],
  server: {
    watch: { ignored: ['**/.sst/**'] },
    // em desenvolvimento o servidor online roda à parte (pnpm dev sobe os dois)
    proxy: { '/ws': { target: 'ws://localhost:8787', ws: true } },
  },
});
