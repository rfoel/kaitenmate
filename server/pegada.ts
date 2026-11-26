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
  /** Print anexado, como data URL (PNG, JPEG ou WebP, até 2 MB): o Pegada guarda e mostra na caixa de entrada. */
  image?: string;
}

/** Feedback espera mais que um evento: é o único lugar onde ele fica, e quem mandou aguarda a resposta
 *  (com print, mais: são até 2 MB para subir). */
const FEEDBACK_TIMEOUT_MS = 6000;
const FEEDBACK_IMAGE_TIMEOUT_MS = 15000;

/**
 * Entrega o feedback na caixa de entrada do Pegada, com a chave de servidor (sem ela o /api/f só aceita
 * o navegador no domínio do site). Devolve o id do Pegada, ou null se não entregou (quem chamou avisa o autor).
 */
export async function sendFeedback(key: string, f: PegadaFeedback, visitor: Visitor | null): Promise<string | null> {
  try {
    const res = await fetch(FEEDBACK_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...f, ...(visitor ?? {}) }),
      signal: AbortSignal.timeout(f.image ? FEEDBACK_IMAGE_TIMEOUT_MS : FEEDBACK_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error(`Pegada recusou o feedback: ${res.status} ${await res.text().catch(() => '')}`);
      return null;
    }
    const body = (await res.json().catch(() => ({}))) as { id?: unknown };
    return typeof body.id === 'string' ? body.id : 'ok';
  } catch (e) {
    console.error('Feedback não chegou ao Pegada', e);
    return null;
  }
}
