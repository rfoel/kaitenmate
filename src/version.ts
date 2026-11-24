// Versão do jogo (do package.json). O mesmo número vai para o navegador e para o servidor:
// no online, quem estiver com uma versão diferente recebe o aviso para recarregar.
import { version } from '../package.json';

export const VERSION: string = version;
