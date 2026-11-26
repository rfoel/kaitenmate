// Changelog dos jogadores (src/changelog.ts) → CHANGELOG.md e notas dos Releases, em inglês.
// O semantic-release chama os modos com flag (release.config.js):
//   pnpm exec tsx scripts/changelog.ts                 → escreve o CHANGELOG.md (falha se o package.json não bater)
//   pnpm exec tsx scripts/changelog.ts --check-next    → falha se não houver entrada NEXT (versão sem texto para o jogador)
//   pnpm exec tsx scripts/changelog.ts --notes [X]     → imprime as notas da versão X, ou da NEXT se X ainda não
//                                                        está carimbada (o semantic-release pede as notas antes e
//                                                        depois do --release)
//   pnpm exec tsx scripts/changelog.ts --release X     → troca a NEXT pela versão X com a data de hoje e reescreve o CHANGELOG.md
import { readFileSync, writeFileSync } from 'node:fs';
import { ENTRIES, NEXT, Release } from '../src/changelog';
import { VERSION } from '../src/version';
import { notes } from './notes';

const SOURCE = new URL('../src/changelog.ts', import.meta.url);
const arg = (flag: string) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? (process.argv[i + 1] ?? '') : undefined;
};

function writeMarkdown(entries: Release[]) {
  const md = [
    "# What's new in Kaitenmate",
    '',
    '_Generated from `src/changelog.ts` — do not edit by hand._',
    '',
    ...entries.map((r) => `## ${r.version} — ${r.date}\n\n${notes(r.version, entries)}`),
  ].join('\n');
  writeFileSync(new URL('../CHANGELOG.md', import.meta.url), md);
}

const hasNext = ENTRIES.some((r) => r.version === NEXT);
const notesOf = arg('--notes');
const releaseAs = arg('--release');

if (process.argv.includes('--check-next')) {
  if (!hasNext) {
    console.error(
      `✕ Há commits feat:/fix: para lançar, mas src/changelog.ts não tem entrada com version NEXT.\n` +
        `  Escreva o que mudou para quem joga (en e pt) numa entrada NEXT no topo, ou use chore:/refactor: se nada mudou para o jogador.`,
    );
    process.exit(1);
  }
} else if (notesOf !== undefined) {
  process.stdout.write(notes(ENTRIES.some((r) => r.version === notesOf) ? notesOf : NEXT));
} else if (releaseAs !== undefined) {
  if (!/^\d+\.\d+\.\d+$/.test(releaseAs)) throw new Error(`versão inválida: ${releaseAs}`);
  const date = new Date().toISOString().slice(0, 10);
  const src = readFileSync(SOURCE, 'utf8');
  const stamped = src.replace(/version: NEXT,(\s*)date: '[^']*'/, `version: '${releaseAs}',$1date: '${date}'`);
  if (stamped === src) throw new Error('não achei a entrada "version: NEXT" em src/changelog.ts');
  writeFileSync(SOURCE, stamped);
  writeMarkdown(ENTRIES.map((r) => (r.version === NEXT ? { ...r, version: releaseAs, date } : r)));
  console.log(`✓ ${releaseAs} (${date}) no src/changelog.ts e no CHANGELOG.md`);
} else {
  const released = ENTRIES.filter((r) => r.version !== NEXT);
  if (released[0].version !== VERSION) {
    console.error(`✕ package.json está em ${VERSION}, mas a última versão lançada em src/changelog.ts é ${released[0].version}.`);
    process.exit(1);
  }
  writeMarkdown(released);
  console.log(`✓ CHANGELOG.md atualizado (versão ${VERSION})`);
}
