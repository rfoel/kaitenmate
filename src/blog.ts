// Endereços do blog (as páginas são geradas por blog/site.ts no build). Fica em src/ porque o jogo
// também linka para os posts (Novidades, rodapé das regras). O blog sai só em inglês e português:
// nos outros idiomas do jogo, os links levam para o inglês.
import type { Lang } from './i18n';

export type BlogLang = 'en' | 'pt';
export const BLOG_LANGS: BlogLang[] = ['en', 'pt'];

/** Idioma do blog para quem joga no idioma `lang`. */
export const blogLang = (lang: Lang): BlogLang => (lang === 'pt' ? 'pt' : 'en');

/** /blog/ ou /blog/pt/ (índice), /blog/<slug> ou /blog/pt/<slug> (post). */
export function blogPath(lang: BlogLang, slug?: string): string {
  const base = lang === 'en' ? '/blog/' : `/blog/${lang}/`;
  return slug ? base + slug : base;
}
