// Notas de uma versão em Markdown (inglês), para o CHANGELOG.md e os Releases do GitHub.
import { ENTRIES, Release } from '../src/changelog';

export function release(version: string, entries: Release[] = ENTRIES): Release {
  const r = entries.find((e) => e.version === version);
  if (!r) throw new Error(`versão ${version} não está em src/changelog.ts`);
  return r;
}

export function notes(version: string, entries: Release[] = ENTRIES): string {
  const r = release(version, entries);
  return `**${r.en.title}**\n\n${r.en.changes.map((c) => `- ${c}`).join('\n')}\n`;
}
