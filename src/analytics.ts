// Eventos de uso para o Pegada (pegada.dev), analytics sem cookies.
// O script (index.html) conta as visitas sozinho e cria window.pegada.track depois que carrega.
// Nunca mandar dados pessoais (email, username, código de sala) nas props.

type Prop = string | number | boolean;

declare global {
  interface Window {
    pegada?: { track(name: string, props?: Record<string, Prop>): void };
  }
}

export function track(name: string, props?: Record<string, Prop | undefined>) {
  if (import.meta.env.DEV) return; // não suja os dados com testes locais
  try {
    const clean: Record<string, Prop> = {};
    for (const [k, v] of Object.entries(props ?? {})) if (v !== undefined) clean[k] = v;
    window.pegada?.track(name, clean);
  } catch {
    // analytics nunca pode quebrar o jogo
  }
}
