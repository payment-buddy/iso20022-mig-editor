# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) and other AI coding
agents when working with code in this repository. It is the single source of
truth for architecture, commands, conventions, and the git workflow.

## What this is

A browser-only, offline-first PWA for exploring ISO 20022 financial message
definitions (the "e-Repository") and authoring **Message Implementation Guides
(MIGs)** — versioned overlays that constrain a standard message for a specific
use. No backend: everything parses, persists, and runs in the browser.

## v2 refactoring (in progress)

The codebase is being refactored in place toward the v2 target described in
[`docs/FUNCTIONAL_SPEC.md`](./docs/FUNCTIONAL_SPEC.md) (what it does) and
[`docs/REFACTORING_PLAN.md`](./docs/REFACTORING_PLAN.md) (the target data
model — a single provenance-carrying projection derived from one field
registry — refactored in six always-green stages). When a change touches an
area the plan covers, follow the plan's target shape rather than extending
the legacy pattern. Everything below describes the code as it stands. Stable
throughout: the MIG YAML file format
([`docs/MIG_FORMAT.md`](./docs/MIG_FORMAT.md)), the tri-state override
semantics, the expression DSL, and the conventions/commands in this file.

## Commands

```bash
npm run dev        # Vite dev server
npm run build      # tsc -b && vite build  (production typecheck + bundle)
npm run typecheck  # tsc --noEmit
npm run lint       # eslint .
npm run format     # prettier --write
npm test           # vitest --run (single pass, CI-style)

npx vitest path/to/file.test.ts          # run one test file (watch)
npx vitest --run path/to/file.test.ts    # run one test file (single pass)
npx vitest -t "name of test"             # run tests matching a name
```

Tests are colocated next to source as `*.test.ts(x)`. There is **no global test
config** (no `test` block in `vite.config.ts`, no `vitest.config`, no
`setupFiles`) — Vitest's default `node` environment is used unless a file opts
in. So per file, as needed: component tests start with `// @vitest-environment
jsdom` plus `import "@testing-library/jest-dom/vitest"`, and IndexedDB tests add
`import "fake-indexeddb/auto"`.

## Architecture

Layered, with a hard rule: **`core/` is pure TypeScript with no React**. UI lives
in `features/`, `app/`, and `components/`. Path alias `@/` → `src/`.

- **`core/types/types.ts`** — the single data model. Read this first. Defines the
  e-Repository shape (`ERepository` → `BusinessArea` → `MessageDefinition` →
  `MessageElement` tree), the MIG overlay (`MessageImplementationGuide`,
  `ElementOverride`, `ConstraintOverride`), and the file form a MIG takes on
  disk (`MigDocument`).
- **`core/model/`** — the model vocabulary shared across layers: `fields.ts` is
  the field registry (one spec per overridable field: label, applicability, ISO
  baseline, classification, rendering) that every field list derives from;
  `path.ts` is the structured `ElementPath` / `ConstraintRef` and the per-message
  `PathIndex` that builds and interns them.
- **`core/erepository/`** — parses the uploaded `.iso20022` repository (a zip of
  XMI) via a streaming SAX parser (`eRepository.ts`), and resolves a message's
  element tree (`resolveMessage.ts`, `elementPath.ts`).
- **`core/mig/`** — all MIG logic: merging, diffing, validation, YAML
  serialization, revisions, and report export. **Only YAML round-trips** (export
  via `serializeMig.ts`, import-validation via `validateMigImport.ts`);
  `migMarkdown.ts` and `migXlsx.ts` are **export-only** reports. The heart of the app.
- **`core/mig/expression/`** — a small lexer→parser→evaluator for the formal
  constraint-expression language (custom DSL on element paths). Used for advisory
  validation of constraint rules; never blocks editing. The XML grammar a
  constraint's `expression` field carries is specified in
  [`docs/RULES.md`](./docs/RULES.md).
- **`core/storage/`** — IndexedDB persistence. `db.ts` is a dependency-free raw
  wrapper around one database (`iso20022`) — connections plus `withStore` /
  `withStores` (one transaction across several stores, resolving on commit).
  `schema.ts` holds the store names and record shapes (schema v3), `migrateV3.ts`
  the v1/v2 upgrade, `sync.ts` the cross-tab change channel. Four object stores:
  `eRepository` (single record), `mig`, `revision`, `trash`; each `*Store.ts`
  wraps one.
- **`app/`** — hash-router (`routes.ts`), shell, route view, recovery screen.
- **`features/repository/`** — repository upload + read-only message explorer.
- **`features/mig/`** — the MIG editor and all MIG-related screens.
- **`components/ui/`** — shadcn/ui components (Radix + Tailwind v4, Phosphor icons).

### Key model concepts (get these wrong and everything breaks)

- **A MIG has two identities** — see `core/mig/migKey.ts`. A minted `id` (UUID)
  is the *stable* one: the `mig` store's key, and what parent links point at.
  `name:version` (`getMigKey`) is the *human* one: unique, and what routes,
  YAML files and the UI carry. A rename changes only the second, so it is one
  record update — nothing reparents, nothing moves.

- **A MIG on disk and a MIG in storage are different types.** `MigDocument` is
  the file shape (no id; parent named `name:version`);
  `MessageImplementationGuide` is the stored shape (`id`; parent by
  `ParentRef`). `core/mig/migDocument.ts` is the only place the two meet —
  `toMigDocuments` out, `adoptMigDocuments` in. Don't hand a stored MIG to the
  serializer or a document to the stores.

- **Overrides are tri-state.** In `ElementOverride`/`ConstraintOverride`, a field
  that is **absent** means *inherit*, an explicit **`null`** means *remove/clear*,
  and a value means *set*. This distinction must survive every merge,
  serialization, and round-trip. Consequence: merges use **key-presence**
  (`{ ...base, ...layer }`), **never `??`** — `??` would treat an intentional
  `null` as absent. See the long comment atop `core/mig/overrideFold.ts`, the
  one home of those semantics.

- **MIGs inherit via a parent chain.** The *effective* overlay is the chain
  merged ancestor→leaf (leaf wins per field; composites like annotations and
  `additionalConstraints` accumulate). `projectMig()` computes it with
  provenance (`mergeOverrides()` flattens it without); this is a computed view
  for diffing/reporting and is **not** stored. The motivating case is a chain of
  community rulebooks that each tighten the previous one (e.g. EPC rulebook →
  CSM rules → bank community rules).

- **`elementOverrides` is keyed by `xmlPath`** (slash-joined element path into the
  message tree), not by element id. That string is `ElementPath.canonical`; a
  *constraint* node lives in its own namespace, `<elementPath>#<ruleName>`
  (`constraintPath` / `parseNodeRef` in `core/model/path.ts`), so a rule can't be
  mistaken for a sibling element.

- **Serialization is a stable contract.** `serializeMig.ts` emits canonical YAML
  in schema/document order so diffs stay stable; `null` is preserved, empty
  collections dropped. Don't casually change the ordering or key emission — read
  the contract comment at the top of the file (and `migConstants.ts` for the
  property orders). The on-disk MIG file format is specified in
  [`docs/MIG_FORMAT.md`](./docs/MIG_FORMAT.md).

- **Revisions are append-only full snapshots.** Each carries a one-line
  `summary` computed once against the previous revision (`core/mig/revisions.ts`);
  the editor debounces snapshotting. Stored one record per revision, keyed
  `[migId, seq]` — append writes only what's new, never the whole history.

### Routing & app gating

Routing is a dependency-free typed hash-router: the URL hash is the single source
of truth (`app/routes.ts` `parseHash`/`hashFor`/`navigate`). `App.tsx` gates the
whole app on a state machine — load repo → `upload` / `ready` / `updating` /
`error` (recovery screen when IndexedDB can't be opened).

## Conventions

- Prettier: no semicolons, double quotes, 2-space, width 80, `es5` trailing
  commas. `cn`/`cva` are registered as Tailwind functions for class sorting.
- TS is strict (`strict: true`, target ES2022) with `noUnusedLocals`,
  `noUnusedParameters`, `noFallthroughCasesInSwitch`,
  `noUncheckedSideEffectImports`, and `verbatimModuleSyntax` (use `import type` —
  inline `type` specifiers are fine, e.g. `import { useState, type FormEvent }`).
- Import from `@/...` (the `src` alias), not deep relative paths; group external
  packages before internal modules.
- Add shadcn components with `npx shadcn@latest add <name>` (config in
  `components.json`; style `radix-mira`, base color neutral, Phosphor icons).
- Keep `core/` free of React/DOM imports so logic stays unit-testable in isolation.

### Naming

- **Components**: PascalCase (`CreateMigDialog`, `ElementDetailEdit`).
- **Types/interfaces**: PascalCase, descriptive (`MessageImplementationGuide`,
  `ElementOverride`).
- **Functions/variables**: camelCase (`parseRepository`, `projectMig`).
- **Event handlers**: `handle` prefix (`handleParsed`, `handleMigDownload`).
- **Booleans**: `is`/`has`/`can` prefixes where natural (`isChoice`, `isTextType`).

### React patterns

- Functional components only; prefer early returns for null/loading states.
- Use `useCallback` for handlers passed as props.
- Use `void` for intentionally unhandled promises (e.g. `void saveMig(mig)`).
- No external state library — local `useState` plus prop drilling.

### Error handling

- `try/catch` around async work; log with `console.error()` plus context.
- Surface user-facing error states in components; degrade gracefully on
  IndexedDB failures (the app has a dedicated recovery screen).

### Testing conventions

- Test files co-located next to source (`serializeMig.test.ts`).
- Descriptive test names; group with `describe`; prefer `async/await` over
  `.then()` chains.
- Opt into environments per file (see [Commands](#commands)).

## Git workflow

- **Only commit when explicitly asked** — never commit unprompted, even after
  finishing a change.
- **Commit directly to `master`** — do *not* create a feature branch first. This
  overrides any default "branch before committing on the default branch" behavior.

## Commits

- **Conforms to [Conventional Commits](https://www.conventionalcommits.org/)** — the header line is
  `type(scope): subject`; a body/footer is fine (and expected) when the change needs explaining beyond the subject.
- **Small, single-purpose commits** — a reviewer should be able to trust a mechanical change (rename across
  many files, reformat to new formatter settings, dependency bump) is "the same everywhere" without reading
  every hunk. That only holds if the commit does *only* that mechanical thing — no logic changes riding along.
  Same reasoning applies to `refactor`: don't mix it into a `fix`/`feat` commit — if the change needs refactoring
  first (to make room) or after (to clean up), that's a separate `refactor` commit.
- **Every commit must build.** Checking out any single commit and building the project must succeed — no
  commit may leave the tree in a broken intermediate state. This also keeps `git bisect` usable.

## Build & offline

`vite build` produces a **single self-contained HTML file** (`vite-plugin-singlefile`)
— the app must work fully offline. PWA sidecars (`public/manifest.json`,
`public/sw.js`, `icon.svg`) are static, not bundled; `src/app/pwa.test.ts` guards
that they stay valid, self-contained, and relative (no external URLs that would
fail offline). The service worker is registered inline in `index.html`.
