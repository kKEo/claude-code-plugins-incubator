# What is tested where

This page maps each part of the project to the asset that checks it, so a reviewer can find the test for a change.

| Area | Files changed | Checked by | Kind |
|---|---|---|---|
| Marketplace manifest | `.claude-plugin/marketplace.json` | `jq empty`; name/source match loop in [Running the tests](running.md) | deterministic, manual run |
| Plugin manifests | `plugins/*/.claude-plugin/plugin.json` | required-field `jq` loop | deterministic, manual run |
| Documentalist skill | `plugins/feature-dev-documentalist/skills/document-phase/SKILL.md` | [Testing by hand](../explore/by-hand.md): phase detection on a throwaway branch | manual |
| Documentalist agents | `plugins/feature-dev-documentalist/agents/*.md` | manual: one `/document-phase <phase>` per agent, read the output file | manual |
| Stop hook | `plugins/feature-dev-documentalist/hooks/*` | `bash -n`; run with `CLAUDE_PLUGIN_ROOT` on clean and dirty trees | deterministic, manual run |
| Scaffold skill and references | `plugins/frontend-scaffold/skills/scaffold-frontend/**` | manual scaffold plus `npm run build`; `frontend-validator` agent | manual |
| Spec skill and agents | `plugins/implementation-spec/skills/**`, `plugins/implementation-spec/agents/*.md` | manual: run the skill on a feature request and check the spec against the readiness reviewer's verdict | manual |
| release-kit scripts | `plugins/release-kit/skills/release-cut/scripts/*.sh`, `…/release-verify/scripts/verify_release.py`, `…/homebrew-tap/assets/homebrew.sh` | `bash -n` on each shell script; `verify_release.py --help-config`; the version tests in `…/release-setup/assets/releases_test.sh`, run from a throwaway copy as in [Testing by hand](../explore/by-hand.md) (17 `ok` lines) | deterministic, manual run |
| release-kit skills | `plugins/release-kit/skills/*/SKILL.md`, `assets/`, `references/` | [Testing by hand](../explore/by-hand.md): the two read-only skills on a repository that has releases; `release-setup` in a throwaway repository. A real release is the only full test of `release-cut` and `homebrew-tap` | manual |
| memors-hooks | `plugins/memors-hooks/hooks/*` | `bash -n`; the hook commands in the plugin README's "Testing" section, run with a temporary `MEMORS_HOME` and `MEMORS_KB`, with each `CLAUDE_PLUGIN_OPTION_<KEY>` on and off. The `memors-learn-repo` skill and its `repo-learner` agent have no script: run the skill on a small repository with a temporary knowledge base and read the report | deterministic for the hooks, by hand for the skill; manual run |
| Mods (plan-progress, session-cost) | `plugins/<name>/hooks/*`, `types/index.d.ts` | `claude plugin test plugins/<name>` (the `*.test.ts(x)` files) and `claude plugin validate plugins/<name>` | deterministic, manual run |
| Validator script | `…/scripts/validate_docs.py` | fixtures `broken-docs` (9 errors) and `renamed-layout` (0 errors, 4 warnings); this repository's docs | deterministic |
| Validator skill text | `…/SKILL.md`, `references/template.md`, `assets/template.json` | `evals/evals.json` cases 0 to 2 | eval harness |
| This documentation | `docs/guide/**` | `scripts/docs-check`, `.github/workflows/docs.yml` | deterministic, CI |
| Root README, docs index | `README.md`, `docs/README.md` | `validate_docs.py --repo-root .` repo checks | deterministic |

## Gaps

- No automated check runs a skill end to end; every skill is exercised by hand.
- `.github/workflows/validate.yml` watches a file that does not exist (see [Continuous integration](../gates/ci.md)), so manifest checks are manual until that workflow is fixed.
- The scaffold's reference files are only checked by generating a project and building it.
- Nothing automated runs `claude plugin test`, so the mods' tests run only when someone runs them by hand (see [Continuous integration](../gates/ci.md)).
