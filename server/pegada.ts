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
/** Id público do site no Pegada (também vai no index.html): não é segredo. */
export const PEGADA_SITE = 'cagfzjwn';
const PAGE_URL = 'https://kaitenmate.com/';
const KIND_PT: Record<string, string> = { bug: 'problema', idea: 'ideia', other: 'outro' };

/** Feedback para a caixa de entrada do Pegada. Falha é ignorada: o feedback já foi salvo no nosso banco. */
export async function sendFeedback(f: { kind: string; message: string; email?: string }) {
  try {
    await fetch(FEEDBACK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        site: PEGADA_SITE,
        url: PAGE_URL,
        kind: KIND_PT[f.kind] ?? 'outro',
        message: f.message,
        ...(f.email ? { contact: f.email } : {}),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    // ignorado: o Pegada é um destino a mais, não o único
  }
}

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
