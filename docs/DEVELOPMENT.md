# Development (zTracker)

This document is for contributors and maintainers. It covers local development, testing, and versioning/release workflow for this repository.

## Maintainer docs

- Use [WORKFLOW_INDEX.md](WORKFLOW_INDEX.md) as the canonical index of zTracker user controls, runtime events, and testing gaps.
- Use [TRACKER_INJECTION_BEHAVIOR.md](TRACKER_INJECTION_BEHAVIOR.md) for the detailed runtime contract of tracker snapshot injection.
- Use [specs/specs-index.md](specs/specs-index.md) for living feature specs and historical design intent.

## Development & testing

Working on the extension locally?

- Install dependencies once with `npm install`.
- Run `npm test` to execute the Jest suite (parser/schema helpers + jsdom render tests).
- Run `npm run typecheck` to type-check tests and `scripts/` too. Jest uses `isolatedModules` (transpile-only), so test type errors only surface here and in editors.
- Run `npm run dev` for a watch build while you iterate.
- Run `npm run debug:tracker-context:json` to print one sample JSON-mode tracker-generation request, including the final prompt array after zTracker snapshot injection and the `json_schema` payload passed to the generator.
- Run `npm run debug:tracker-context:xml` to print one sample XML prompt-engineering tracker-generation request, including the final prompt array and rendered XML instructions.
- Run `npm run debug:tracker-context:toon` to print one sample TOON prompt-engineering tracker-generation request, including the final prompt array and rendered TOON instructions.

Test boundaries to remember:

- Keep executable logic in import-safe modules under `src/` so Jest can load it without booting the full extension entrypoint.
- Avoid importing `src/index.tsx` in tests because it wires browser and SillyTavern side effects.
- Use jsdom for DOM behavior and lightweight injected context objects for host-state dependent helpers.
- Use `src/test-utils/sillytavern-host-harness.ts` for shared host-boundary setup such as `SillyTavern.getContext()`, event registration, `#send_but`, `#message_template`, and `#form_create` scaffolding.
- Prefer `bootExtensionForTest()` when a suite needs to initialize `initializeGlobalUI()` or another explicit boot seam; keep suite-local wrappers as thin composition over the shared harness instead of rebuilding host install logic.
- Keep using narrower local fixtures for pure logic tests; the shared host harness is for host-boundary behavior, not as a default test dependency.
- Register any custom Handlebars helpers explicitly in tests that need them.

## Temporary sillytavern-utils-lib patch

zTracker hands the library system prompt to `buildPrompt` as `systemPromptContent`, an option that `sillytavern-utils-lib` 1.0.64 does not have yet. Until a release ships it:

- The dependency is pinned to exactly `1.0.64` and `patches/sillytavern-utils-lib+1.0.64.patch` (touching only `dist/prompt-builder.js`) is applied by `patch-package` from the `postinstall` script. `.gitattributes` marks `patches/*.patch` as `-text` so `core.autocrlf` cannot corrupt it.
- The option's type comes from the module augmentation in `src/sillytavern-utils-lib-augmentation.ts`, and `src/__tests__/sillytavern-utils-lib-patch.test.ts` fails when the installed bundle is not patched.
- Upstream PR: https://github.com/bmen25124/SillyTavern-Utils-Lib/pull/1

When upstream releases the option: bump `sillytavern-utils-lib`, delete the patch file and `src/sillytavern-utils-lib-augmentation.ts`, and remove `patch-package` (and the `postinstall` script and `.gitattributes` rule) if nothing else uses it. After touching the dependency, re-create the patch with `npx patch-package sillytavern-utils-lib`.

## AI agent split

For GitHub Copilot or other coding agents:

- Use `.github/skills/sillytavern-extension-development/` for general SillyTavern extension knowledge such as manifest fields, `SillyTavern.getContext()`, events, interceptors, upstream compatibility, and generic host-level validation strategy.
- Use this document for zTracker-specific commands, local build and test workflow, release steps, and contributor operations in this repository.
- Keep repo-only procedures here instead of moving them into the general skill.

## Versioning

- Canonical version lives in `package.json`; `manifest.json` is derived. Do not edit manifest version manually.
- `npm run sync-version` updates derived files; it runs automatically before dev/build/test and during `npm version`.
- CI can run `npm run check-version` (strict mode) to fail fast on drift without rewriting files.
- Bump versions with `npm version <patch|minor|major>` to keep SemVer tags and changelog aligned.
- Follow the [release checklist](#release-checklist) below when bumping versions.
- See [../CHANGELOG.md](../CHANGELOG.md) for release history.

## Release checklist

1. Move the `Unreleased` entries in `CHANGELOG.md` into a `## [X.Y.Z] - YYYY-MM-DD` section. The Release notes are taken from that heading.
2. Run `npm run build` and commit the rebuilt `dist/`. SillyTavern installs straight from the repo, so a stale `dist/` ships a stale extension.
3. Run `npm version <patch|minor|major>` (bumps `package.json`, syncs `manifest.json`, tags `vX.Y.Z`).
4. Run `git push --follow-tags`.
5. The `Release` workflow (`.github/workflows/release.yml`) rebuilds, fails if `dist/` or `manifest.json` differ from the committed files, and publishes the GitHub Release with the changelog section as notes. Re-run it for an existing tag via the workflow's manual dispatch; delete an existing Release first to republish.
