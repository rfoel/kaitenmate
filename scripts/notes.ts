// Notas de uma versão em Markdown (inglês), para o CHANGELOG.md e os Releases do GitHub.
import { CHANGELOG, Release } from '../src/changelog';

export function release(version: string): Release {
  const r = CHANGELOG.find((e) => e.version === version);
  if (!r) throw new Error(`versão ${version} não está em src/changelog.ts`);
  return r;
}

export function notes(version: string): string {
  const r = release(version);
  return `**${r.en.title}**\n\n${r.en.changes.map((c) => `- ${c}`).join('\n')}\n`;
}

/** "v0.5.0 — Climb the leaderboard": título da tag e do Release. */
export const releaseTitle = (version: string) => `v${version} — ${release(version).en.title}`;
