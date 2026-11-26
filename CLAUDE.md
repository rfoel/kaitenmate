# Kaitenmate

Ver o README (rodar, produção, versões). Gerenciador de pacotes: **pnpm** (workspace em `pnpm-workspace.yaml`); `pnpm run deploy`, não `pnpm deploy`.

## Commits e versões
- Commits em [Conventional Commits](https://www.conventionalcommits.org): o semantic-release calcula a versão
  por eles no push para a `main` (`feat:` sobe o minor, `fix:` o patch; `chore:`, `refactor:`, `docs:`, `ci:` não lançam).
- `feat:`/`fix:` precisa de uma entrada `version: NEXT, date: ''` no topo de `src/changelog.ts`, escrita para
  jogadores em inglês e português, no mesmo commit; sem ela o Release falha e nada vai para produção.
- Não mexer na `version` do `package.json` nem no `CHANGELOG.md` à mão: o semantic-release cuida dos dois.
- Pode commitar e dar push direto na `main`: o push lança a versão e faz o deploy de produção.
