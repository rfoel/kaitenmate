import { ClientMsg, ServerMsg, WS_PATH } from './protocol';

/** Conexão WebSocket com o servidor do jogo. Abre sob demanda. */
export class OnlineClient {
  private ws: WebSocket | null = null;
  private pending: ClientMsg[] = [];

  constructor(
    private onMessage: (msg: ServerMsg) => void,
    private onClose: () => void,
  ) {}

  private open() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}${WS_PATH}`);
    this.ws = ws;
    ws.onopen = () => {
      for (const m of this.pending) ws.send(JSON.stringify(m));
      this.pending = [];
    };
    ws.onmessage = (e) => this.onMessage(JSON.parse(e.data) as ServerMsg);
    ws.onclose = () => {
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
