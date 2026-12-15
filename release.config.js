// semantic-release (Release workflow, a cada push na main): o número da versão vem dos commits
// (feat: → 0.x+1.0, fix: → 0.x.y+1, BREAKING CHANGE → 1.0.0; chore:, refactor:, docs:… não lançam).
// O texto da versão vem da entrada NEXT de src/changelog.ts (scripts/changelog.ts): sem ela, não lança.
// fix(deps): (atualização de dependência) não lança versão nem pede changelog: não muda nada para quem joga,
// e vai para produção no deploy de qualquer push.
export default {
  branches: ['main'],
  plugins: [
    ['@semantic-release/commit-analyzer', { releaseRules: [{ scope: 'deps', release: false }] }],
    [
      '@semantic-release/exec',
      {
        verifyReleaseCmd: 'pnpm exec tsx scripts/changelog.ts --check-next',
        // pedido duas vezes: antes do prepare (a entrada ainda é NEXT) e depois (já carimbada com a versão)
        generateNotesCmd: 'pnpm exec tsx scripts/changelog.ts --notes ${nextRelease.version}',
        prepareCmd: 'pnpm exec tsx scripts/changelog.ts --release ${nextRelease.version}',
      },
    ],
    ['@semantic-release/npm', { npmPublish: false }],
    [
      '@semantic-release/git',
      {
        assets: ['package.json', 'src/changelog.ts', 'CHANGELOG.md'],
        message: 'chore(release): ${nextRelease.version} [skip ci]',
      },
    ],
    [
      '@semantic-release/github',
      {
        // "v0.10.0 — Climb the leaderboard": o título é a primeira linha das notas (**Título**)
        releaseNameTemplate: "v${nextRelease.version} — ${nextRelease.notes.split('\\n')[0].replace(/\\*\\*/g, '')}",
        successComment: false,
        failComment: false,
      },
    ],
  ],
};
