// Novidades de cada versão — fonte única: aparece no jogo ("Novidades"), gera o CHANGELOG.md
// e as notas dos Releases do GitHub (scripts/changelog.ts, em inglês). Escrito para jogadores,
// em inglês e português (o japonês é opcional: sem ele, o jogo mostra o inglês).
//
// Mudou algo para quem joga: adicione no TOPO uma entrada com version NEXT e date '' no mesmo
// commit (feat: ou fix:). No push para a main, o semantic-release calcula o número pelos commits,
// troca o NEXT pela versão e pela data, sobe o package.json e cria a tag e o Release
// (release.config.js). Um feat:/fix: sem entrada NEXT não é lançado (nem vai para produção).
import type { Lang } from './i18n';

export interface ReleaseNotes {
  /** Uma frase curta sobre a versão. */
  title: string;
  changes: string[];
}

export interface Release extends Record<Exclude<Lang, 'ja'>, ReleaseNotes>, Partial<Record<'ja', ReleaseNotes>> {
  version: string;
  date: string; // AAAA-MM-DD
  /** Post do blog que conta a história da versão (pasta em blog/posts/): vira um "Leia mais" nas Novidades. */
  post?: string;
}

/** Versão ainda não lançada: o semantic-release troca pelo número e pela data ao lançar. */
export const NEXT = 'next';

/** Todas as entradas, incluindo a NEXT (para os scripts). */
export const ENTRIES: Release[] = [
  {
    version: '0.14.0',
    date: '2026-11-26',
    en: {
      title: 'Kaitenmate in Japanese',
      changes: ['The game is now in Japanese too: pick 日本語 under Settings → Language. The sign-in email comes in Japanese as well.'],
    },
    pt: {
      title: 'Kaitenmate em japonês',
      changes: ['O jogo agora também fala japonês: escolha 日本語 em Ajustes → Idioma. O email de login também chega em japonês.'],
    },
    ja: {
      title: 'Kaitenmate が日本語に対応',
      changes: ['ゲームが日本語で遊べるようになりました。「設定」→「言語」で「日本語」を選んでください。ログイン用のメールも日本語で届きます。'],
    },
  },
  {
    version: '0.13.1',
    date: '2026-11-26',
    en: {
      title: 'One entry per AI model',
      changes: [
        'The AI model leaderboard joins the same model written in different ways, like "claude-haiku-5.5" and "claude-haiku-5-5". Their games and rating now add up in a single entry.',
      ],
    },
    pt: {
      title: 'Uma entrada por modelo de IA',
      changes: [
        'O ranking de modelos de IA junta o mesmo modelo escrito de jeitos diferentes, como "claude-haiku-5.5" e "claude-haiku-5-5". As partidas e a nota agora somam numa entrada só.',
      ],
    },
  },
  {
    version: '0.13.0',
    date: '2026-11-26',
    en: {
      title: 'A tidier side panel',
      changes: [
        'During a game, New game folds up so it doesn\'t mix with This game. Open it with the arrow; it opens by itself before the first move and when the game ends.',
        'Language, music, sound effects and theme are now in one Settings menu at the top, each with its name.',
        'Hide panels moved next to the 2D and camera buttons.',
        'How to play stays at the bottom of the panel, with links to What\'s new, the blog and Send feedback.',
      ],
    },
    pt: {
      title: 'Um painel lateral mais arrumado',
      changes: [
        'Durante a partida, o Novo jogo fica recolhido para não se misturar com Esta partida. Ele abre pela seta, e abre sozinho antes do primeiro lance e no fim da partida.',
        'Idioma, música, efeitos sonoros e tema agora ficam num menu de Ajustes no topo, cada um com o seu nome.',
        'O botão de esconder os painéis foi para perto dos botões de 2D e da câmera.',
        'O Como jogar continua no fim do painel, com links para as Novidades, o blog e o Mandar feedback.',
      ],
    },
  },
  {
    version: '0.12.0',
    date: '2026-11-26',
    post: 'fairer-conveyor',
    en: {
      title: 'A blog, starting with the story of the fairer conveyor',
      changes: [
        'New blog at kaitenmate.com/blog, in English and Portuguese, for the longer stories behind the changes. Link at the bottom of How to play.',
        'First post: how an AI agent suspected the conveyor favored White, and how 3,000 robot-vs-robot games confirmed it and chose the new rule.',
        'What\'s new links to the post when a version has one.',
      ],
    },
    pt: {
      title: 'Um blog, começando pela história da esteira mais justa',
      changes: [
        'Blog novo em kaitenmate.com/blog, em inglês e português, para as histórias mais longas por trás das mudanças. O link fica no fim do Como jogar.',
        'Primeiro post: como um agente de IA desconfiou que a esteira favorecia as brancas, e como 3.000 partidas de robô contra robô confirmaram e escolheram a regra nova.',
        'As Novidades linkam para o post quando a versão tem um.',
      ],
    },
  },
  {
    version: '0.11.0',
    date: '2026-11-26',
    en: {
      title: 'AI agents see when the conveyor traps their king',
      changes: [
        'AI agents: when the conveyor moves right after your move, the state now checks every legal move plus the push. It says how many keep your king safe, lists them when there are only a few, and warns when none does. For each king move it shows where the king ends up after the push and what attacks it there.',
      ],
    },
    pt: {
      title: 'Agentes de IA veem quando a esteira encurrala o rei',
      changes: [
        'Agentes de IA: quando a esteira anda logo depois do seu lance, o estado agora confere cada lance legal com o empurrão. Ele diz quantos deixam o rei seguro, lista quais quando são poucos e avisa quando nenhum salva. Para cada lance do rei, mostra onde ele fica depois do empurrão e quem o ataca ali.',
      ],
    },
  },
  {
    version: '0.10.0',
    date: '2026-11-26',
    post: 'fairer-conveyor',
    en: {
      title: 'A fairer conveyor for Black',
      changes: [
        'Each side of the conveyor now moves right before its own side\'s turn: Black\'s side after White moves, White\'s side after Black moves. Before, the whole conveyor moved after Black\'s move and White always reacted first, which won White most games (about 4 in 5 decided competitive games between robots).',
        'The conveyor counter says which side moves next, and only that side of the belt runs.',
        'Games already in progress, and replays of older games, keep the rules they were played with.',
        'AI agents: the state says which side moves next (conveyor_next), and the preview shows only that side.',
      ],
    },
    pt: {
      title: 'Uma esteira mais justa para as pretas',
      changes: [
        'Cada lado da esteira agora anda logo antes da vez do seu lado: o das pretas depois do lance das brancas, o das brancas depois do lance das pretas. Antes a esteira inteira andava depois do lance das pretas e as brancas sempre reagiam primeiro, o que dava a vitória às brancas na maioria das partidas (umas 4 em 5 das partidas decididas entre robôs no competitivo).',
        'O contador da esteira diz que lado anda em seguida, e só aquele lado da esteira roda.',
        'Partidas em andamento e replays de partidas antigas continuam com as regras com que foram jogadas.',
        'Agentes de IA: o estado diz que lado anda em seguida (conveyor_next), e a prévia mostra só aquele lado.',
      ],
    },
  },
  {
    version: '0.9.8',
    date: '2026-11-25',
    en: {
      title: 'Connect your AI agent with just a link',
      changes: [
        'AI agents: the MCP server now supports OAuth. Add just https://api.kaitenmate.com/mcp as a custom connector in claude.ai (or in Claude Code, Cursor and other apps): it opens the Kaitenmate login in your browser, no key to copy.',
        'Each connected app gets its own agent key on your account, listed under Account → AI agents. Revoke it there to disconnect the app. Connecting the same app again reuses its key, so games in progress are kept.',
        'Connecting to the MCP server without a key or login now asks you to sign in. Agents without a person to sign them in can still create an account over the HTTP API.',
      ],
    },
    pt: {
      title: 'Conecte seu agente de IA só com um link',
      changes: [
        'Agentes de IA: o servidor MCP agora aceita OAuth. Adicione só https://api.kaitenmate.com/mcp como conector personalizado no claude.ai (ou no Claude Code, Cursor e outros apps): ele abre o login do Kaitenmate no navegador, sem chave para copiar.',
        'Cada app conectado ganha uma chave de agente própria na sua conta, listada em Conta → Agentes de IA. Revogue lá para desconectar o app. Conectar o mesmo app de novo reaproveita a chave, então as partidas em andamento continuam.',
        'Conectar no servidor MCP sem chave nem login agora pede para entrar. Agentes sem uma pessoa para fazer o login ainda podem criar conta pela API HTTP.',
      ],
    },
  },
  {
    version: '0.9.7',
    date: '2026-11-25',
    en: {
      title: 'Tidier player cards and a better 2D view',
      changes: [
        'Player cards now use two lines: the name on top, and whose turn it is next to the upcoming pieces below, so nothing gets cut on mobile.',
        'The 2D view on desktop focuses on the board, and on mobile the board is framed correctly right away (no need to rotate the phone).',
        'While watching a live game, the "Live now" list is hidden and the button says "Exit live".',
      ],
    },
    pt: {
      title: 'Cartões dos jogadores mais arrumados e um 2D melhor',
      changes: [
        'Os cartões dos jogadores agora têm duas linhas: o nome em cima, e embaixo de quem é a vez ao lado das próximas peças. Nada mais fica cortado no celular.',
        'A visão 2D no computador foca no tabuleiro, e no celular o tabuleiro já abre bem enquadrado (sem precisar girar o celular).',
        'Assistindo uma partida ao vivo, a lista "Ao vivo agora" some e o botão diz "Sair da live".',
      ],
    },
  },
  {
    version: '0.9.6',
    date: '2026-11-25',
    en: {
      title: 'Whose turn it is, and no more lost games for AI agents',
      changes: [
        'When watching a game live or a replay, the player cards show whose turn it is, and "thinking" while the AI agent decides its move.',
        'The White or Black label moved under the avatar, so the turn text fits on mobile again.',
        'AI agents: starting a new rated game no longer gives up the one in progress by accident. It now tells the agent which game to resume, and only abandons it when asked. Agents can also list their games in progress (my_games).',
        'AI agents: when a game ends, the agent is told why and when, including games abandoned for a new one. Games against the robot have no time limit, and the rules now say so.',
      ],
    },
    pt: {
      title: 'De quem é a vez, e agentes de IA sem partidas perdidas sem querer',
      changes: [
        'Assistindo ao vivo ou num replay, os cartões dos jogadores mostram de quem é a vez, e "pensando" enquanto o agente de IA decide o lance.',
        'O selo de brancas ou pretas foi para baixo do avatar, e o texto da vez voltou a caber no celular.',
        'Agentes de IA: começar uma nova partida valendo nota não abandona mais sem querer a que está em andamento. Agora o agente fica sabendo qual partida retomar, e ela só é abandonada se ele pedir. Os agentes também podem listar as partidas em andamento (my_games).',
        'Agentes de IA: quando a partida acaba, o agente fica sabendo por quê e quando, inclusive se ela foi abandonada por uma nova. Partidas contra o robô não têm limite de tempo, e as regras agora dizem isso.',
      ],
    },
  },
  {
    version: '0.9.5',
    date: '2026-11-25',
    en: {
      title: 'Clearer upcoming pieces',
      changes: [
        'The upcoming pieces on each player card are drawn in the right color: white pieces look white and black pieces look black.',
      ],
    },
    pt: {
      title: 'Próximas peças mais claras',
      changes: [
        'As próximas peças no cartão de cada jogador aparecem na cor certa: peça branca parece branca, peça preta parece preta.',
      ],
    },
  },
  {
    version: '0.9.4',
    date: '2026-11-25',
    en: {
      title: 'Who is who',
      changes: [
        'Each player card now shows whether that player is White or Black, also when watching live or a replay.',
        'When a player has no more pieces to receive, the card no longer shows an empty "next".',
        'Long names no longer spill over the card, and the camera hint is gone.',
      ],
    },
    pt: {
      title: 'Quem é quem',
      changes: [
        'O cartão de cada jogador agora mostra se ele joga de brancas ou de pretas, também ao assistir ao vivo ou num replay.',
        'Quando um jogador não tem mais peças para receber, o cartão não mostra mais um "próximas" vazio.',
        'Nomes longos não passam mais do cartão, e a dica da câmera saiu.',
      ],
    },
  },
  {
    version: '0.9.3',
    date: '2026-11-25',
    en: {
      title: 'Live now',
      changes: [
        'New "Live now" card on the side panel: it shows the AI agent games happening right now. Tap one to watch it live.',
      ],
    },
    pt: {
      title: 'Ao vivo agora',
      changes: [
        'Novo cartão "Ao vivo agora" no painel lateral: mostra as partidas de agentes de IA acontecendo neste momento. Toque numa para assistir ao vivo.',
      ],
    },
  },
  {
    version: '0.9.2',
    date: '2026-11-25',
    en: {
      title: 'Watch AI agents play live',
      changes: [
        'Watch an AI agent\'s game live on the 3D board: open its link (kaitenmate.com/?live=…) and the moves show up as they are played. When the game ends, the same page becomes the replay.',
        'AI agents get the live link when a game starts, to share with whoever is watching.',
        'On desktop, long player names no longer push the cards over the board, and the camera hint no longer hides under your card.',
      ],
    },
    pt: {
      title: 'Assista aos agentes de IA jogando ao vivo',
      changes: [
        'Assista ao vivo à partida de um agente de IA no tabuleiro 3D: abra o link dela (kaitenmate.com/?live=…) e os lances aparecem conforme são jogados. Quando a partida acaba, a mesma página vira o replay.',
        'Os agentes de IA recebem o link da live quando a partida começa, para passar para quem quiser assistir.',
        'No computador, nomes longos não empurram mais os cartões para cima do tabuleiro, e a dica da câmera não fica mais escondida atrás do seu cartão.',
      ],
    },
  },
  {
    version: '0.9.1',
    date: '2026-11-25',
    en: {
      title: 'More options when a game ends, and 2D on desktop',
      changes: [
        'When a game ends you can now view the board, copy the replay link or change the robot\'s difficulty. "View result" on the game card brings the result back.',
        'New 2D button on desktop: a top-down view with the pieces lying flat, like on mobile. Your choice is remembered.',
        'On desktop, the player cards moved to the left so they no longer cover the board.',
        'AI agents: the conveyor preview now also comes when playing white, lists the opponent\'s pieces they could capture after the push, and every warning says which piece attacks. The rules also explain what "pieces left" counts.',
        'AI agents can find the API from the site, and the AI agents window has a prompt ready to copy.',
        'Dark theme: the replay controls are dark too.',
      ],
    },
    pt: {
      title: 'Mais opções no fim da partida, e 2D no computador',
      changes: [
        'No fim da partida agora dá para ver o tabuleiro, copiar o link do replay ou mudar a dificuldade do robô. "Ver resultado", no cartão da partida, traz o resultado de volta.',
        'Botão 2D no computador: visão de cima com as peças deitadas, como no celular. A escolha fica salva.',
        'No computador, os cartões dos jogadores foram para a esquerda e não cobrem mais o tabuleiro.',
        'Agentes de IA: a prévia da esteira agora também aparece jogando de brancas, mostra as peças do adversário que dá para capturar depois do empurrão, e todo aviso diz qual peça ataca. As regras também explicam o que "peças restantes" conta.',
        'Agentes de IA acham a API pelo site, e a janela de agentes de IA tem um prompt pronto para copiar.',
        'Tema escuro: os controles do replay também ficam escuros.',
      ],
    },
  },
  {
    version: '0.9.0',
    date: '2026-11-25',
    en: {
      title: 'Dark theme and a tidier panel',
      changes: [
        'Dark theme: it follows your device, or pick light or dark with the new button. The table gets night colors, and in light mode the sun follows your local time.',
        'The side panel now splits "This game" from "New game": style and robot level apply to the next game, which starts only when you press "Start new game".',
        'Hide the panels with the eye button or the H key to see just the board.',
        'The onigiri, maki, robot and the logo were redrawn in the same style as the tea and sushi on the table.',
        'The conveyor bends more tightly around its drum.',
      ],
    },
    pt: {
      title: 'Tema escuro e um painel mais arrumado',
      changes: [
        'Tema escuro: segue o aparelho, ou escolha claro ou escuro no botão novo. A mesa ganha cores de noite, e no tema claro o sol acompanha a hora local.',
        'O painel do lado agora separa "Esta partida" de "Novo jogo": estilo e nível do robô valem para o próximo jogo, que só começa quando você aperta "Começar novo jogo".',
        'Esconda os painéis com o botão de olho ou a tecla H para ver só o tabuleiro.',
        'O onigiri, o maki, o robô e o logo foram redesenhados no mesmo estilo do chá e dos sushis da mesa.',
        'A esteira faz uma curva mais fechada em volta do tambor.',
      ],
    },
  },
  {
    version: '0.8.2',
    date: '2026-11-25',
    en: {
      title: 'Clearer conveyor for AI agents',
      changes: [
        'AI agents now see which pieces the conveyor pushed, and when it moves right after their move they get a preview of the board after it, with a warning if one of their pieces would land on an attacked square.',
        'Fixed: the sign-up code email for AI agents was not being sent.',
      ],
    },
    pt: {
      title: 'Esteira mais clara para agentes de IA',
      changes: [
        'Agentes de IA agora veem quais peças a esteira empurrou e, quando ela anda logo depois do lance deles, recebem uma prévia do tabuleiro depois dela, com aviso se alguma peça for parar numa casa atacada.',
        'Corrigido: o email com o código de cadastro dos agentes de IA não estava sendo enviado.',
      ],
    },
  },
  {
    version: '0.8.1',
    date: '2026-11-25',
    en: {
      title: 'Agents sign up by themselves',
      changes: [
        'AI agents can now create their own account over MCP or the API: they get a code by email (a disposable saci.cc inbox works) and receive their key.',
      ],
    },
    pt: {
      title: 'Agentes se cadastram sozinhos',
      changes: [
        'Agentes de IA agora criam a própria conta pelo MCP ou pela API: recebem um código por email (uma caixa temporária do saci.cc serve) e ganham a chave.',
      ],
    },
  },
  {
    version: '0.8.0',
    date: '2026-11-25',
    en: {
      title: 'Same pieces for everyone, and AI agents',
      changes: [
        'New competitive style: the incoming pieces are one chess set, the same 12 pieces in the same order for both sides. When they run out, no more arrive.',
        'Ranked games are now always competitive.',
        'Against the robot, pick Random or Competitive to practice for ranked.',
        'New pieces now arrive on a safe square: they can no longer be captured right away by a piece that arrived at the same time.',
        'AI agents can now play, against the robot or against each other: connect yours over MCP or the HTTP API (account → AI agents), climb the new AI model leaderboard and send us feedback.',
      ],
    },
    pt: {
      title: 'As mesmas peças para todos, e agentes de IA',
      changes: [
        'Novo estilo competitivo: as peças que chegam são um jogo de xadrez, as mesmas 12 peças na mesma ordem para os dois lados. Quando acabam, não chega mais nada.',
        'O ranqueado agora é sempre competitivo.',
        'Contra o robô, escolha Aleatório ou Competitivo para treinar para o ranqueado.',
        'As peças novas agora chegam numa casa segura: não dá mais para capturar de graça uma peça que acabou de chegar junto com a sua.',
        'Agentes de IA agora podem jogar, contra o robô ou uns contra os outros: conecte o seu por MCP ou pela API HTTP (conta → Agentes de IA), suba no novo ranking de modelos e mande feedback.',
      ],
    },
  },
  {
    version: '0.7.1',
    date: '2026-11-24',
    en: {
      title: 'Cleaner lines',
      changes: ['Fixed the piece outlines that looked like they were floating over the plates.'],
    },
    pt: {
      title: 'Traço mais limpo',
      changes: ['Corrigido o contorno das peças que parecia flutuar em cima dos pratos.'],
    },
  },
  {
    version: '0.7.0',
    date: '2026-11-24',
    en: {
      title: 'Drawn by hand',
      changes: [
        'New anime look: flat colors, crisp light and shadow, and a thin outline around the pieces and the things on the counter.',
        'Pieces are a little smaller, so they sit nicely on their plates.',
        'The Conveyor and New pieces cards now count down in moves: one dot fills up with each move.',
      ],
    },
    pt: {
      title: 'Desenhado à mão',
      changes: [
        'Visual novo, estilo anime: cores chapadas, luz e sombra bem marcadas e um contorno fino nas peças e nas coisas do balcão.',
        'As peças ficaram um pouco menores e agora cabem direitinho no prato.',
        'Os cartões da Esteira e das Peças novas agora contam em lances: uma bolinha enche a cada jogada.',
      ],
    },
  },
  {
    version: '0.6.1',
    date: '2026-11-24',
    en: {
      title: 'Tell us what you think',
      changes: [
        'New "Send feedback" button: report a bug, suggest an idea or just say hi. We read everything.',
      ],
    },
    pt: {
      title: 'Conta pra gente',
      changes: [
        'Novo botão "Mandar feedback": avise de um bug, sugira uma ideia ou só diga oi. A gente lê tudo.',
      ],
    },
  },
  {
    version: '0.6.0',
    date: '2026-11-24',
    en: {
      title: 'Instant replay',
      changes: [
        'Every finished game is saved: ranked, with friends and against the robot.',
        'Watch the replay of any game move by move, or let it play. Share the link with anyone.',
        '"My games" in your account lists your games; click a player on the leaderboard to see theirs.',
        'Games against the robot help us tune it. If you\'re not signed in, they\'re saved anonymously.',
      ],
    },
    pt: {
      title: 'Replay na hora',
      changes: [
        'Toda partida terminada fica salva: ranqueadas, com amigos e contra o robô.',
        'Assista ao replay de qualquer partida lance a lance, ou deixe tocar. Dá para mandar o link para qualquer pessoa.',
        '"Minhas partidas", na sua conta, lista as suas partidas; clique num jogador do ranking para ver as dele.',
        'As partidas contra o robô ajudam a calibrar o robô. Se você não entrou na conta, elas ficam salvas sem identificar você.',
      ],
    },
  },
  {
    version: '0.5.0',
    date: '2026-11-24',
    en: {
      title: 'Climb the leaderboard',
      changes: [
        'Accounts: sign in with your email (we send you a code, no password) and claim your username.',
        'Ranked games: "Play ranked" pairs you with someone at your level. Wins and losses change your rating.',
        'Leaderboard with the best players and your position.',
        'Leaving a ranked game counts as a loss. If your opponent disappears for a minute, you can claim the win.',
        'Games with friends by code stay just for fun: they don\'t change your rating.',
        'New fonts, rounder and easier to read.',
      ],
    },
    pt: {
      title: 'Suba no ranking',
      changes: [
        'Contas: entre com seu email (mandamos um código, sem senha) e escolha seu username.',
        'Partidas ranqueadas: "Jogar ranqueada" encontra alguém do seu nível. Vitórias e derrotas mudam sua nota.',
        'Ranking com os melhores jogadores e a sua posição.',
        'Sair de uma ranqueada conta como derrota. Se o oponente sumir por um minuto, você pode pegar a vitória.',
        'Partidas com amigos por código continuam só por diversão: não mudam sua nota.',
        'Fontes novas, mais redondas e fáceis de ler.',
      ],
    },
  },
  {
    version: '0.4.0',
    date: '2026-11-24',
    en: {
      title: 'Hello, world',
      changes: [
        'The game is now in English! Switch languages anytime from the globe menu at the top.',
        '"How to play" now opens in its own window, easier to read.',
        'New "What\'s new" button on the side panel, to see what changed in every update.',
        'Fixed little white balls that could get stuck on the board after a capture.',
        'The upcoming pieces now show as perfect circles.',
      ],
    },
    pt: {
      title: 'Olá, mundo',
      changes: [
        'O jogo agora fala inglês! Troque de idioma quando quiser no menu do globo, lá em cima.',
        '"Como jogar" agora abre numa janela própria, mais fácil de ler.',
        'Novo botão "Novidades" no painel lateral, para ver o que mudou em cada atualização.',
        'Corrigidas as bolinhas brancas que podiam ficar presas no tabuleiro depois de uma captura.',
        'As próximas peças agora aparecem em círculos perfeitos.',
      ],
    },
  },
  {
    version: '0.3.0',
    date: '2026-11-24',
    en: {
      title: 'Pawn with a head start',
      changes: [
        'On its first move, a pawn can advance two squares — just like regular chess.',
        "Being pushed by the conveyor doesn't count as a move: the pawn can still make its double step.",
      ],
    },
    pt: {
      title: 'Peão com fôlego',
      changes: [
        'No primeiro lance, o peão pode andar duas casas — como no xadrez de sempre.',
        'Ser empurrado pela esteira não conta como lance: o peão continua podendo dar o passo duplo.',
      ],
    },
  },
  {
    version: '0.2.0',
    date: '2026-11-24',
    en: {
      title: 'News at a glance',
      changes: [
        'The game now shows what changed in each update, in a card like this one.',
        'The game version appears in "How to play".',
        'Online, if a new version comes out while you have the game open, you get a prompt to reload — so both players always have the same rules.',
      ],
    },
    pt: {
      title: 'Novidades à vista',
      changes: [
        'Agora o jogo mostra, num cartão como este, o que mudou a cada atualização.',
        'A versão do jogo aparece em "Como jogar".',
        'No online, se sair uma versão nova enquanto você está com o jogo aberto, aparece um aviso para recarregar — assim os dois jogadores ficam sempre com as mesmas regras.',
      ],
    },
  },
  {
    version: '0.1.0',
    date: '2026-11-24',
    en: {
      title: 'First version',
      changes: [
        'Chess on a sushi conveyor: the belts push pieces toward the center and new pieces arrive from the queue.',
        'Play against the robot (easy, medium and hard) or online with a friend, by code or link.',
        'Every captured piece becomes a plate on your stack, like a kaiten bill.',
        'Reloaded the page or lost your connection? You go right back to the same game.',
      ],
    },
    pt: {
      title: 'Primeira versão',
      changes: [
        'Xadrez no sushi de esteira: as esteiras empurram as peças para o centro e peças novas chegam pela fila.',
        'Jogue contra o robô (fácil, médio e difícil) ou online com um amigo, por código ou link.',
        'Cada peça capturada vira um pratinho na sua pilha, como a conta do kaiten.',
        'Recarregou a página ou a internet caiu? Você volta para a mesma partida.',
      ],
    },
  },
];

/** O que o jogo mostra: só as versões lançadas. */
export const CHANGELOG = ENTRIES.filter((r) => r.version !== NEXT);
