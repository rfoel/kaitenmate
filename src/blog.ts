// Endereços do blog (as páginas são geradas por blog/site.ts no build). Fica em src/ porque o jogo
// também linka para os posts (Novidades, rodapé das regras).
import type { Lang } from './i18n';

export type BlogLang = Lang;
export const BLOG_LANGS: BlogLang[] = ['en', 'pt'];

/** /blog/ ou /blog/pt/ (índice), /blog/<slug> ou /blog/pt/<slug> (post). */
export function blogPath(lang: BlogLang, slug?: string): string {
  const base = lang === 'en' ? '/blog/' : `/blog/${lang}/`;
  return slug ? base + slug : base;
}
