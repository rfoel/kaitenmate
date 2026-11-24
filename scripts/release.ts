// Tag e Release do GitHub da versão atual, como parte do `npm run deploy`:
//   npx tsx scripts/release.ts --check    → antes do deploy: se a versão é nova, confere se dá para lançar
//   npx tsx scripts/release.ts            → depois do deploy: cria a tag vX.Y.Z, dá push e cria o Release
//   npx tsx scripts/release.ts --dry-run  → mostra o que faria, sem fazer
//
// Versão que já tem tag (deploy de correção sem subir a versão) não gera tag nem Release.
import { execFileSync } from 'node:child_process';
import { VERSION } from '../src/version';
import { notes, release, releaseTitle } from './notes';

const TAG = `v${VERSION}`;
const BRANCH = 'main';
const check = process.argv.includes('--check');
const dryRun = process.argv.includes('--dry-run');

const run = (cmd: string, args: string[]) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const tryRun = (cmd: string, args: string[]) => {
  try {
    return run(cmd, args);
  } catch {
    return null;
  }
};
const fail = (msg: string): never => {
  console.error(`✕ ${msg}`);
  process.exit(1);
};

/** Commit da tag, ou null se ela ainda não existe. */
const tagCommit = tryRun('git', ['rev-list', '-n', '1', TAG]);
const head = run('git', ['rev-parse', 'HEAD']);

if (tagCommit) {
  const where = tagCommit === head ? 'neste commit' : `em ${tagCommit.slice(0, 7)}`;
  console.log(`• ${TAG} já existe ${where}: sem tag nem Release novos (suba a versão para lançar uma nova).`);
  process.exit(0);
}

release(VERSION); // falha cedo se faltar a entrada no changelog

if (check) {
  const branch = run('git', ['branch', '--show-current']);
  if (branch !== BRANCH) fail(`versão nova (${TAG}) só sai da ${BRANCH}; você está em "${branch || 'HEAD solto'}".`);
  const dirty = run('git', ['status', '--porcelain']);
  if (dirty) {
    fail(`versão nova (${TAG}) precisa de tudo commitado (a tag marca o código publicado):\n${dirty}`);
  }
  if (tryRun('gh', ['auth', 'status']) === null) fail('o gh não está logado (gh auth login): ele cria o Release.');
  console.log(`✓ ${TAG} pronta para lançar: depois do deploy saem a tag e o Release.`);
  process.exit(0);
}

const steps: [string, string[]][] = [
  ['git', ['tag', '-a', TAG, '-m', releaseTitle(VERSION)]],
  ['git', ['push', 'origin', BRANCH, '--follow-tags']],
  ['gh', ['release', 'create', TAG, '--title', releaseTitle(VERSION), '--notes', notes(VERSION), '--latest']],
];

for (const [cmd, args] of steps) {
  const shown = `${cmd} ${args.map((a) => (/[\s—*]/.test(a) ? JSON.stringify(a) : a)).join(' ')}`;
  if (dryRun) {
    console.log(`(dry-run) ${shown}`);
    continue;
  }
  try {
    const out = run(cmd, args);
    if (out) console.log(out);
  } catch (e) {
    // o deploy já foi: avisa o que falta fazer à mão
    fail(`o deploy saiu, mas falhou: ${shown}\n${(e as { stderr?: string }).stderr ?? e}`);
  }
}
if (!dryRun) console.log(`✓ ${TAG} lançada: tag e Release criados.`);
