// Gera o CHANGELOG.md a partir de src/changelog.ts e confere se a versão do package.json bate.
//   npx tsx scripts/changelog.ts            → escreve CHANGELOG.md (falha se a versão não bater)
//   npx tsx scripts/changelog.ts --notes X  → imprime as notas da versão X (para o Release do GitHub)
// Os dois saem em inglês (o idioma padrão do jogo).
import { writeFileSync } from 'node:fs';
import { CHANGELOG } from '../src/changelog';
import { VERSION } from '../src/version';

const notes = (v: string) => {
  const r = CHANGELOG.find((e) => e.version === v);
  if (!r) throw new Error(`versão ${v} não está em src/changelog.ts`);
  return `**${r.en.title}**\n\n${r.en.changes.map((c) => `- ${c}`).join('\n')}\n`;
};

const i = process.argv.indexOf('--notes');
if (i >= 0) {
  process.stdout.write(notes(process.argv[i + 1] ?? VERSION));
} else {
  if (CHANGELOG[0].version !== VERSION) {
    console.error(`✕ package.json está em ${VERSION}, mas a última entrada de src/changelog.ts é ${CHANGELOG[0].version}.`);
    process.exit(1);
  }
  const md = [
    "# What's new in Kaitenmate",
    '',
    '_Generated from `src/changelog.ts` — do not edit by hand._',
    '',
    ...CHANGELOG.map((r) => `## ${r.version} — ${r.date}\n\n${notes(r.version)}`),
  ].join('\n');
  writeFileSync(new URL('../CHANGELOG.md', import.meta.url), md);
  console.log(`✓ CHANGELOG.md atualizado (versão ${VERSION})`);
}
