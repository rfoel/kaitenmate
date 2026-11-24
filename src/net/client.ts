import { ClientMsg, ServerMsg, WS_PATH } from './protocol';

/** Conexão WebSocket com o servidor do jogo. Abre sob demanda. */
export class OnlineClient {
  private ws: WebSocket | null = null;
  private pending: ClientMsg[] = [];

  constructor(
    private onMessage: (msg: ServerMsg) => void,
    private onClose: () => void,
  ) {}

  private keepAlive: number | null = null;

  private url(): string {
    // em produção o WebSocket fica em outro endereço (API Gateway); localmente, no mesmo host em /ws
    const fromBuild = import.meta.env.VITE_WS_URL as string | undefined;
    if (fromBuild) return fromBuild;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    return `${proto}://${location.host}${WS_PATH}`;
  }

  private open() {
    const ws = new WebSocket(this.url());
    this.ws = ws;
    ws.onopen = () => {
      for (const m of this.pending) ws.send(JSON.stringify(m));
      this.pending = [];
      // o API Gateway derruba conexões paradas por 10 min: um ping a cada 4 min mantém viva
      if (this.keepAlive !== null) clearInterval(this.keepAlive);
      this.keepAlive = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'ping' }));
      }, 4 * 60 * 1000);
    };
    ws.onmessage = (e) => this.onMessage(JSON.parse(e.data) as ServerMsg);
    ws.onclose = () => {
      if (this.keepAlive !== null) clearInterval(this.keepAlive);
      this.keepAlive = null;
      if (this.ws !== ws) return;
      this.ws = null;
      this.pending = [];
      this.onClose();
    };
  }

  send(msg: ClientMsg) {
    if (!this.ws) this.open();
    if (this.ws!.readyState === WebSocket.OPEN) this.ws!.send(JSON.stringify(msg));
    else this.pending.push(msg);
  }

  close() {
    const ws = this.ws;
    this.ws = null;
    this.pending = [];
    ws?.close();
  }
}
