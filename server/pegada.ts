// Eventos do servidor para o Pegada (pegada.dev), para o que só o servidor sabe com certeza.
// ip e userAgent do jogador ligam o evento à visita dele no site; o Pegada não guarda esses dados.
// Falha no analytics nunca pode atrapalhar o jogo: timeout curto e erros ignorados.

export type Props = Record<string, string | number | boolean | undefined>;

export interface Visitor {
  ip?: string;
  userAgent?: string;
}

const URL = 'https://pegada.dev/api/track';
const FEEDBACK_URL = 'https://pegada.dev/api/f';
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

/** Feedback como o Pegada recebe (tipos em português, contexto em texto livre). */
export interface PegadaFeedback {
  kind: 'problema' | 'ideia' | 'outro';
  message: string;
  /** Até 1000 caracteres: de onde veio, quem mandou, versão, partida. */
  context: string;
  /** Página ou link relacionado (até 300). */
  where: string;
  contact?: string;
}

/**
 * Cópia do feedback na caixa de entrada do Pegada, com a chave de servidor (sem ela o /api/f só aceita
 * o navegador no domínio do site). O original já está no nosso banco: falha aqui é ignorada.
 */
export async function sendFeedback(key: string, f: PegadaFeedback, visitor: Visitor | null) {
  try {
    const res = await fetch(FEEDBACK_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...f, ...(visitor ?? {}) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) console.warn(`Pegada recusou o feedback: ${res.status} ${await res.text().catch(() => '')}`);
  } catch (e) {
    console.warn('Feedback não chegou ao Pegada', e);
  }
}
