// Eventos do servidor para o Pegada (pegada.dev), para o que só o servidor sabe com certeza.
// ip e userAgent do jogador ligam o evento à visita dele no site; o Pegada não guarda esses dados.
// Falha no analytics nunca pode atrapalhar o jogo: timeout curto e erros ignorados.

export type Props = Record<string, string | number | boolean | undefined>;

export interface Visitor {
  ip?: string;
  userAgent?: string;
}

const URL = 'https://pegada.dev/api/track';
const TIMEOUT_MS = 1500;

export async function sendEvent(key: string, name: string, props: Props, visitor: Visitor | null) {
  const clean: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(props)) if (v !== undefined) clean[k] = v;
  try {
    await fetch(URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, props: clean, ...(visitor ?? {}) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    // ignorado: analytics é opcional
  }
}
