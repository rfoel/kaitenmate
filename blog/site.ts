// Blog do Kaitenmate: posts em Markdown (blog/posts/<slug>/en.md e pt.md) viram páginas estáticas no build
// (vite.config.ts) e são servidos na hora no `pnpm dev`. Endereços:
//   /blog/              índice em inglês        /blog/pt/              índice em português
//   /blog/<slug>        post em inglês          /blog/pt/<slug>        post em português
//   /blog/feed.xml      RSS em inglês           /blog/pt/feed.xml      RSS em português
//   /sitemap.xml        sitemap do site inteiro (jogo, privacidade e blog), só no build com SITE_URL
// Cada post começa com um cabeçalho (title, description, date: AAAA-MM-DD) entre linhas de ---.
// Post com `draft: true` aparece só no `pnpm dev`.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { marked } from 'marked';
import { blogPath, BLOG_LANGS, BlogLang } from '../src/blog';

const POSTS_DIR = new URL('./posts/', import.meta.url);

export interface Post {
  slug: string;
  lang: BlogLang;
  title: string;
  description: string;
  date: string;
  draft: boolean;
  html: string;
}

const TEXT = {
  en: {
    blog: 'Blog',
    blogTitle: 'Kaitenmate blog',
    blogDescription: 'How Kaitenmate, chess on a sushi conveyor belt, is made and why its rules change.',
    other: 'Português',
    play: 'Play Kaitenmate',
    allPosts: '← All posts',
    draft: 'draft',
    empty: 'No posts yet.',
    locale: 'en-US',
  },
  pt: {
    blog: 'Blog',
    blogTitle: 'Blog do Kaitenmate',
    blogDescription: 'Como o Kaitenmate, o xadrez no sushi de esteira, é feito e por que as regras mudam.',
    other: 'English',
    play: 'Jogar Kaitenmate',
    allPosts: '← Todos os posts',
    draft: 'rascunho',
    empty: 'Nenhum post ainda.',
    locale: 'pt-BR',
  },
} satisfies Record<BlogLang, Record<string, string>>;

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function parse(slug: string, lang: BlogLang, source: string): Post {
  const m = source.match(/^---\n([\s\S]*?)\n---\n/);
  if (!m) throw new Error(`blog/posts/${slug}/${lang}.md: falta o cabeçalho entre linhas de ---`);
  const meta: Record<string, string> = {};
  for (const line of m[1].split('\n')) {
    const i = line.indexOf(':');
    if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  for (const key of ['title', 'description', 'date'])
    if (!meta[key]) throw new Error(`blog/posts/${slug}/${lang}.md: falta "${key}" no cabeçalho`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meta.date)) throw new Error(`blog/posts/${slug}/${lang}.md: date deve ser AAAA-MM-DD`);
  return {
    slug,
    lang,
    title: meta.title,
    description: meta.description,
    date: meta.date,
    draft: meta.draft === 'true',
    html: marked.parse(source.slice(m[0].length), { async: false }),
  };
}

/** Todos os posts, do mais novo para o mais antigo. Sem `withDrafts`, os rascunhos ficam de fora. */
export function loadPosts(withDrafts = false): Post[] {
  if (!existsSync(POSTS_DIR)) return [];
  const posts: Post[] = [];
  for (const dir of readdirSync(POSTS_DIR, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const slug = dir.name;
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || slug === 'pt' || slug === 'feed.xml')
      throw new Error(`blog/posts/${slug}: use só letras minúsculas, números e hífens (e não "pt")`);
    for (const lang of BLOG_LANGS) {
      const file = new URL(`${slug}/${lang}.md`, POSTS_DIR);
      if (!existsSync(file)) throw new Error(`blog/posts/${slug}: falta o ${lang}.md (todo post sai em inglês e português)`);
      posts.push(parse(slug, lang, readFileSync(file, 'utf8')));
    }
  }
  return posts.filter((p) => withDrafts || !p.draft).sort((a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug));
}

const formatDate = (date: string, lang: BlogLang) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString(TEXT[lang].locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

const other = (lang: BlogLang): BlogLang => (lang === 'en' ? 'pt' : 'en');

const CSS = `
:root{--ink:#3b3330;--muted:#8f8073;--soft:#6f6157;--paper:#fbf7ee;--card:#fffaf1;--line:#e7dcc9;--line-dark:#d6c6ab;
--sage:#5b8f6a;--sage-dark:#44704f;--coral:#d2553a;--code:#f3ecdf;color-scheme:light;
--font-body:'Nunito',system-ui,-apple-system,sans-serif;--font-display:'Fredoka','Nunito',system-ui,-apple-system,sans-serif}
html[data-theme='dark']{--ink:#f1e8da;--muted:#a99b8d;--soft:#cbbfb1;--paper:#1f1b25;--card:#2b2631;--line:#3d3644;--line-dark:#4b4253;
--sage-dark:#a9c7b1;--coral:#f08a70;--code:#342e3b;color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:500 17px/1.65 var(--font-body);-webkit-font-smoothing:antialiased}
a{color:var(--coral);text-underline-offset:3px}
.top{max-width:760px;margin:0 auto;padding:20px 16px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.logo{display:flex;align-items:center;gap:10px;font:700 24px var(--font-display);color:var(--ink);text-decoration:none}
.logo img{width:36px;height:36px}.logo span span{color:var(--sage-dark)}
.top nav{display:flex;gap:16px;font-weight:700;font-size:15px}
main{max-width:760px;margin:0 auto;padding:8px 16px 48px}
h1,h2,h3{font-family:var(--font-display);font-weight:600;line-height:1.25;letter-spacing:-.01em}
h1{font-size:clamp(30px,6vw,42px);margin:16px 0 8px}
h2{font-size:24px;margin:40px 0 8px}h3{font-size:19px;margin:28px 0 6px}
.meta{color:var(--muted);font-size:15px;margin:0 0 32px}
.lede{font-size:19px;color:var(--soft)}
p,li{margin:10px 0}ul,ol{padding-left:24px}
blockquote{margin:20px 0;padding:4px 18px;border-left:4px solid var(--sage);background:var(--card);border-radius:0 12px 12px 0;color:var(--soft)}
code{font:14px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--code);padding:2px 5px;border-radius:5px}
pre{background:var(--code);padding:14px 16px;border-radius:12px;overflow-x:auto}pre code{padding:0;background:none}
.table{overflow-x:auto;margin:20px 0}
table{border-collapse:collapse;width:100%;font-size:15px;font-variant-numeric:tabular-nums}
th,td{padding:8px 10px;border-bottom:1px solid var(--line);text-align:left;white-space:nowrap}
th{font-family:var(--font-display);font-weight:600;border-bottom:2px solid var(--line-dark)}
img{max-width:100%;border-radius:12px}
hr{border:none;border-top:1px solid var(--line);margin:36px 0}
.posts{list-style:none;padding:0;margin:24px 0}
.posts li{margin:0 0 14px;padding:18px 20px;background:var(--card);border:1.5px solid var(--line);border-radius:16px}
.posts a{font:600 21px/1.3 var(--font-display);color:var(--ink);text-decoration:none}
.posts a:hover{color:var(--coral)}
.posts p{margin:6px 0 0;color:var(--soft);font-size:16px}.posts time{color:var(--muted);font-size:14px}
.tag{display:inline-block;margin-left:8px;padding:1px 8px;border-radius:99px;background:var(--coral);color:#fbf7ee;font-size:12px;vertical-align:middle}
footer{max-width:760px;margin:0 auto;padding:24px 16px 64px;display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap;border-top:1px solid var(--line)}
.play{display:inline-block;padding:12px 22px;border-radius:14px;background:var(--sage);color:#fbf7ee;font:600 17px var(--font-display);text-decoration:none;box-shadow:0 4px 0 #44704f}
.play:hover{filter:brightness(1.05)}
`;

// mesmo tema do jogo (localStorage "kaitenmate:theme"), antes do primeiro desenho
const THEME_SCRIPT = `try{var tp=localStorage.getItem('kaitenmate:theme')||'auto';document.documentElement.dataset.theme=tp==='dark'||(tp==='auto'&&matchMedia('(prefers-color-scheme: dark)').matches)?'dark':'light'}catch(e){}`;

interface PageInfo {
  lang: BlogLang;
  path: string;
  otherPath: string;
  title: string;
  description: string;
  type: 'website' | 'article';
  body: string;
}

function page(site: string, p: PageInfo): string {
  const t = TEXT[p.lang];
  const ol = other(p.lang);
  return `<!doctype html>
<html lang="${p.lang === 'pt' ? 'pt-BR' : 'en'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(p.title)}</title>
<meta name="description" content="${esc(p.description)}">
<meta name="theme-color" content="#d2553a">
<script>${THEME_SCRIPT}</script>
<link rel="canonical" href="${site}${p.path}">
<link rel="alternate" hreflang="${p.lang}" href="${site}${p.path}">
<link rel="alternate" hreflang="${ol}" href="${site}${p.otherPath}">
<link rel="alternate" type="application/rss+xml" title="${esc(t.blogTitle)}" href="${site}${blogPath(p.lang)}feed.xml">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/favicon-32.png" sizes="32x32" type="image/png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta property="og:type" content="${p.type}">
<meta property="og:site_name" content="Kaitenmate">
<meta property="og:locale" content="${p.lang === 'pt' ? 'pt_BR' : 'en_US'}">
<meta property="og:title" content="${esc(p.title)}">
<meta property="og:description" content="${esc(p.description)}">
<meta property="og:url" content="${site}${p.path}">
<meta property="og:image" content="${site}/og-image.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Fredoka:wght@500;600;700&family=Nunito:wght@500;600;700;800&display=swap" rel="stylesheet">
<style>${CSS}</style>
</head>
<body>
<header class="top">
<a class="logo" href="/"><img src="/favicon.svg" alt="" width="36" height="36"><span>kaiten<span>mate</span></span></a>
<nav><a href="${blogPath(p.lang)}">${t.blog}</a><a href="${p.otherPath}" hreflang="${ol}" lang="${ol}">${TEXT[p.lang].other}</a></nav>
</header>
<main>
${p.body}
</main>
<footer><a class="play" href="/">${t.play}</a><a href="${site}${blogPath(p.lang)}feed.xml">RSS</a></footer>
</body>
</html>
`;
}

/** Envolve as tabelas para rolarem de lado no celular sem empurrar a página. */
const wrapTables = (html: string) => html.replace(/<table>/g, '<div class="table"><table>').replace(/<\/table>/g, '</table></div>');

export function renderPost(post: Post, site = ''): string {
  const t = TEXT[post.lang];
  const draft = post.draft ? `<span class="tag">${t.draft}</span>` : '';
  return page(site, {
    lang: post.lang,
    path: blogPath(post.lang, post.slug),
    otherPath: blogPath(other(post.lang), post.slug),
    title: `${post.title} · Kaitenmate`,
    description: post.description,
    type: 'article',
    body: `<article>
<h1>${esc(post.title)}${draft}</h1>
<p class="meta"><time datetime="${post.date}">${formatDate(post.date, post.lang)}</time></p>
${wrapTables(post.html)}
</article>
<p><a href="${blogPath(post.lang)}">${t.allPosts}</a></p>`,
  });
}

export function renderIndex(lang: BlogLang, posts: Post[], site = ''): string {
  const t = TEXT[lang];
  const mine = posts.filter((p) => p.lang === lang);
  const items = mine
    .map(
      (p) => `<li><time datetime="${p.date}">${formatDate(p.date, lang)}</time><br><a href="${blogPath(lang, p.slug)}">${esc(p.title)}</a>${p.draft ? `<span class="tag">${t.draft}</span>` : ''}<p>${esc(p.description)}</p></li>`,
    )
    .join('\n');
  return page(site, {
    lang,
    path: blogPath(lang),
    otherPath: blogPath(other(lang)),
    title: t.blogTitle,
    description: t.blogDescription,
    type: 'website',
    body: `<h1>${t.blogTitle}</h1>\n<p class="lede">${t.blogDescription}</p>\n${mine.length ? `<ul class="posts">\n${items}\n</ul>` : `<p>${t.empty}</p>`}`,
  });
}

export function renderFeed(lang: BlogLang, posts: Post[], site = ''): string {
  const t = TEXT[lang];
  const items = posts
    .filter((p) => p.lang === lang)
    .map((p) => {
      const url = `${site}${blogPath(lang, p.slug)}`;
      return `<item><title>${esc(p.title)}</title><link>${url}</link><guid>${url}</guid><pubDate>${new Date(`${p.date}T12:00:00Z`).toUTCString()}</pubDate><description>${esc(p.description)}</description></item>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0"><channel>
<title>${esc(t.blogTitle)}</title><link>${site}${blogPath(lang)}</link><description>${esc(t.blogDescription)}</description><language>${lang === 'pt' ? 'pt-BR' : 'en'}</language>
${items}
</channel></rss>
`;
}

/** Todas as páginas do blog, por caminho de arquivo no dist (blog/<slug>/index.html etc.). */
export function blogFiles(posts: Post[], site = ''): Record<string, string> {
  const files: Record<string, string> = {};
  const file = (path: string) => (path.endsWith('/') ? `${path}index.html` : `${path}/index.html`).slice(1);
  for (const lang of BLOG_LANGS) {
    files[file(blogPath(lang))] = renderIndex(lang, posts, site);
    files[`${blogPath(lang).slice(1)}feed.xml`] = renderFeed(lang, posts, site);
  }
  for (const p of posts) files[file(blogPath(p.lang, p.slug))] = renderPost(p, site);
  return files;
}

/** sitemap.xml do site inteiro: jogo, páginas de privacidade e blog, com os pares en/pt ligados por hreflang. */
export function renderSitemap(posts: Post[], site: string): string {
  const url = (path: string, opts: { lastmod?: string; alternates?: Record<string, string> } = {}) => {
    const alt = Object.entries(opts.alternates ?? {})
      .map(([lang, href]) => `<xhtml:link rel="alternate" hreflang="${lang}" href="${site}${href}"/>`)
      .join('');
    return `<url><loc>${site}${path}</loc>${opts.lastmod ? `<lastmod>${opts.lastmod}</lastmod>` : ''}${alt}</url>`;
  };
  const pair = (en: string, pt: string) => ({ en, pt });
  const privacy = pair('/privacy.html', '/privacidade.html');
  const index = pair(blogPath('en'), blogPath('pt'));
  const newest = posts[0]?.date;
  const urls = [
    url('/'),
    url(privacy.en, { alternates: privacy }),
    url(privacy.pt, { alternates: privacy }),
    ...BLOG_LANGS.map((lang) => url(index[lang], { lastmod: newest, alternates: index })),
    ...posts.map((p) => {
      const alternates = pair(blogPath('en', p.slug), blogPath('pt', p.slug));
      return url(alternates[p.lang], { lastmod: p.date, alternates });
    }),
  ];
  return `<?xml version="1.0" encoding="utf-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls.join('\n')}
</urlset>
`;
}
