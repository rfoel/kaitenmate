// Entrada do build da Cassette (cassette.gg, `pnpm build:cassette`; o vite.config.ts troca o main.ts por esta): no
// frame deles o localStorage é o do jogador na Cassette e só fica pronto depois de Cassette.ready. O main.ts lê a
// sessão, os ajustes e a partida salva logo que carrega, então só entra depois. Os links que abririam outra aba
// (blog, novidades, guia dos agentes, email) passam pelo openExternal da Cassette, que pergunta ao jogador.
interface CassetteClient {
  openExternal(url: string): void;
}
declare const Cassette: { ready: Promise<CassetteClient>; started(): void };

const cassette = await Cassette.ready;
document.addEventListener(
  'click',
  (e) => {
    const a = (e.target as Element | null)?.closest?.('a[href]');
    if (!(a instanceof HTMLAnchorElement)) return;
    const href = a.getAttribute('href') ?? '';
    if (href.startsWith('#')) return;
    e.preventDefault();
    cassette.openExternal(href.startsWith('mailto:') ? href : new URL(href, 'https://kaitenmate.com/').href);
  },
  true,
);
await import('./main');
Cassette.started();

export {};
