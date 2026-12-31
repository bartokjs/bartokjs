# Contributing

Thanks for considering a contribution. For non-obvious conventions and the project's quirks, see [AGENTS.md](./AGENTS.md).

## Questions, ideas, and bug reports

Ask a question or share an idea in [Discussions](https://github.com/bartokjs/bartokjs/discussions). If you found a bug, or the docs are wrong or unclear, [open an issue](https://github.com/bartokjs/bartokjs/issues/new/choose).

## Setup

```sh
pnpm install
```

Local development expects the latest minor of the most recent Node LTS, and a recent pnpm. Published packages support a broader range — every LTS plus every Current Node release still maintained upstream — but dev/build scripts may rely on features that landed in recent LTS minors.

Concrete pins live in `engines.node` (`package.json`, the published support range) and `packageManager` (root `package.json`, the pnpm version; the `pnpm/action-setup` step in `.github/workflows/*.yml` reads it from there). Renovate keeps both current.

## Layout

- `packages/*` — published libraries.
- `examples/*` — consumer demos that can be copied out with giget.
- `packages/_template/` and `examples/_template/` — scaffolds; copy from these when adding new packages.

## Common commands

```sh
pnpm dev      # watch-build all packages
pnpm build    # one-off build
pnpm test     # full suite: per-package tests + Oxfmt check
pnpm format   # format the repo with Oxfmt
```

Inside a package, `pnpm test` runs `test:unit` (vitest), `test:typecheck` (tsc), `test:lint` (oxlint), and `test:package` (publint).

## Adding a package

Copy `packages/_template/` to `packages/<name>/`, rename `@<projname>/template-package` to `@<projname>/<name>` in its `package.json`, drop `"private": true`, fill in `description`/`keywords` and the `readme.md` `TODO:` placeholders, and run `pnpm install`. Claude Code users: `/new-package <name>` does this in one step.

## Code style and commits

Oxfmt and Oxlint are authoritative — running `pnpm format` and `pnpm test:lint` should leave nothing to argue about. Pre-commit hooks (husky + lint-staged) auto-format staged files.

If you'd rather run formatters by hand, opt out of the hooks per-commit with `git commit --no-verify` (or `-n`), or for the whole shell session with `export HUSKY=0`. Either is fine — just make sure CI is green before you push.

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`, `chore:`, `docs:`, `refactor:`, `test:`, `release:`.

## Pull requests

- One logical change per PR.
- Code-quality CI (`.github/workflows/cq.yml`) must pass.
- A maintainer will review and merge.

## Releases

Releases are cut by a maintainer via the `Publish to NPM` workflow in GitHub Actions, which runs `./version <semver>` and publishes to npm via `pnpm -r publish`. A version's notes are written into `packages/bartokjs/CHANGELOG.md` before that, and the workflow fails without them.
