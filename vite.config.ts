import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { AGENT_GUIDE, LLMS_TXT, NOT_THE_WEBSOCKET } from './server/agent-guide';
import { blogFiles, loadPosts, renderSitemap } from './blog/site';
import { ENTRIES } from './src/changelog';

// Endereço público do site (ex.: SITE_URL=https://kaitenmate.com pnpm build).
// Usado nas tags de SEO e na prévia de compartilhamento, que exigem URL absoluta.
const SITE_URL = (process.env.SITE_URL ?? '').replace(/\/$/, '');

// Porta de entrada para agentes de IA que chegam pelo site (llmstxt.org): o mesmo texto que a API serve,
// gerado a partir de server/agent-guide.ts para não desatualizar.
const AGENT_FILES: Record<string, string> = { '/llms.txt': LLMS_TXT, '/llms-full.txt': AGENT_GUIDE };

/**
 * Build da Cassette (cassette.gg, `pnpm build:cassette`, sai em dist-cassette e vira kaitenmate-cassette.zip): o jogo
 * roda num frame deles, sem origem e em caminho próprio por build. Por isso caminhos relativos, o script deles primeiro
 * no <head>, o jogo começando depois de Cassette.ready (src/cassette.ts), o worker do robô embutido
 * (src/ai-worker.cassette.ts) e sem as tags do site (canonical, manifest, prévia, llms.txt, blog).
 */
function cassette(): Plugin {
  let outDir = '';
  return {
    name: 'kaitenmate-cassette',
    configResolved(c) {
      outDir = c.build.outDir;
    },
    transformIndexHtml: {
      order: 'pre',
      handler: (html) =>
        html
          .replace('<head>', '<head>\n    <script src="https://cassette.gg/sdk/v2-shim.js"></script>')
          // o localStorage só vale depois de Cassette.ready: o tema salvo entra pelo main.ts
          .replace(/var tp = localStorage\.getItem\('kaitenmate:theme'\) \|\| 'auto';/, "var tp = 'auto';")
          .replace(/\s*<link rel="(canonical|apple-touch-icon|manifest|alternate)"[^>]*>/g, '')
          .replace(/\s*<meta (property="og:|name="twitter:)[^>]*>/g, '')
          .replace(/\s*<script type="application\/ld\+json">[\s\S]*?<\/script>/, '')
          .replace('src="/src/main.ts"', 'src="/src/cassette.ts"')
          .replace('href="/src/style.css"', 'href="./src/style.css"')
          .replaceAll(/"\/(favicon\.svg|favicon-32\.png)"/g, '"./$1"'),
    },
    closeBundle() {
      for (const f of ['llms.txt', 'llms-full.txt', 'blog', 'sitemap.xml', 'robots.txt', 'og-image.png', 'manifest.webmanifest', 'apple-touch-icon.png', 'icon-192.png', 'privacidade.html', 'privacy.html'])
        rmSync(`${outDir}/${f}`, { recursive: true, force: true });
    },
  };
}

export default defineConfig(({ mode }) => ({
  ...(mode === 'cassette'
    ? {
        base: './',
        build: { outDir: 'dist-cassette' },
        resolve: { alias: [{ find: /^\.\/ai-worker$/, replacement: fileURLToPath(new URL('./src/ai-worker.cassette.ts', import.meta.url)) }] },
      }
    : {}),
  plugins: [
    ...(mode === 'cassette' ? [cassette()] : []),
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
}));
