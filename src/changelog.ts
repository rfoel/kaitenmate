// Novidades de cada versão — fonte única: aparece no jogo ("Novidades"), gera o CHANGELOG.md
// e as notas dos Releases do GitHub (scripts/changelog.ts). Escrito para jogadores, em pt-BR.
//
// Ao lançar uma versão: adicione uma entrada no TOPO e suba a "version" do package.json
// para o mesmo número (o deploy falha se os dois não baterem).

export interface Release {
  version: string;
  date: string; // AAAA-MM-DD
  /** Uma frase curta sobre a versão. */
  title: string;
  changes: string[];
}

export const CHANGELOG: Release[] = [
  {
    version: '0.3.0',
    date: '2026-11-24',
    title: 'Peão com fôlego',
    changes: [
      'No primeiro lance, o peão pode andar duas casas — como no xadrez de sempre.',
      'Ser empurrado pela esteira não conta como lance: o peão continua podendo dar o passo duplo.',
    ],
  },
  {
    version: '0.2.0',
    date: '2026-11-24',
    title: 'Novidades à vista',
    changes: [
      'Agora o jogo mostra, num cartão como este, o que mudou a cada atualização.',
      'A versão do jogo aparece em "Como jogar".',
      'No online, se sair uma versão nova enquanto você está com o jogo aberto, aparece um aviso para recarregar — assim os dois jogadores ficam sempre com as mesmas regras.',
    ],
  },
  {
    version: '0.1.0',
    date: '2026-11-24',
    title: 'Primeira versão',
    changes: [
      'Xadrez no sushi de esteira: as esteiras empurram as peças para o centro e peças novas chegam pela fila.',
      'Jogue contra o robô (fácil, médio e difícil) ou online com um amigo, por código ou link.',
      'Cada peça capturada vira um pratinho na sua pilha, como a conta do kaiten.',
      'Recarregou a página ou a internet caiu? Você volta para a mesma partida.',
    ],
  },
];
