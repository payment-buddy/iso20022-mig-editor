# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) and other AI coding
agents when working with code in this repository. It is the single source of
truth for architecture, commands, conventions, and the git workflow.

## What this is

A browser-only, offline-first PWA for exploring ISO 20022 financial message
definitions (the "e-Repository") and authoring **Message Implementation Guides
(MIGs)** — versioned overlays that constrain a standard message for a specific
use. No backend: everything parses, persists, and runs in the browser.

## v2 refactoring (complete)

The codebase was refactored in place to the v2 target described in
[`docs/FUNCTIONAL_SPEC.md`](./docs/FUNCTIONAL_SPEC.md). The target data model
is what the code now is: a single provenance-carrying projection derived from
one field registry. Stable across the whole refactor: the
MIG YAML file format ([`docs/MIG_FORMAT.md`](./docs/MIG_FORMAT.md)), the
tri-state override semantics, the expression DSL, and the
conventions/commands in this file.

## Commands

```bash
npm run dev        # Vite dev server
npm run build      # tsc -b && vite build  (production typecheck + bundle)
npm run typecheck  # tsc -b  (the app and the Vite config; nothing is emitted)
npm run lint       # eslint .
npm run format     # prettier --write, on *.ts, *.tsx and public/sw.js
npm test           # vitest --run (single pass, CI-style)
npm run test:e2e   # playwright test (browser smoke suite; builds first)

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

The **browser smoke suite** lives in `e2e/` (Playwright, Chromium; first run
needs `npx playwright install chromium`). It drives the *built* app — upload,
create, edit, undo, export, Compare, Merge — at 1440 px and 390 px, against the
miniature repository in `e2e/fixtures/`, and fails on any error the page logs.
Specs are named `*.e2e.ts` so Vitest's default glob leaves them alone; find
controls by role and accessible name, as `e2e/app.ts` does.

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
  `path.ts` is the structured `ElementPath`, the constraint-ref spelling
  (`<element>#<rule>`) and the per-message `PathIndex` that builds and interns
  paths.
- **`core/erepository/`** — parses the uploaded `.iso20022` repository (a zip of
  XMI) via a streaming SAX parser (`eRepository.ts`), and resolves a message's
  element tree (`resolveMessage.ts`, `elementPath.ts`).
- **`core/mig/`** — all MIG logic; the heart of the app. `projectMig.ts` is the
  one read model (see below) and `overrideFold.ts` the merge semantics it shares
  with `effectiveMig.ts`; `diff.ts` is the one diff engine (two entry points:
  a projection vs. its ISO baseline, and two documents' declared overrides).
  **Only YAML round-trips** (export via `serializeMig.ts`, import-validation via
  `validateMigImport.ts`); `migMarkdown.ts` and `migXlsx.ts` are **export-only**
  reports.
- **`core/search/`** — the ⌘K palette's three scopes. `searchMessages.ts` and
  `searchMigs.ts` search *text* (the standard, and what a MIG authors);
  `searchOverrides.ts` searches **state** — which fields a MIG overrides at all,
  which no text query can find. `search.ts` is their shared model.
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
- **`app/`** — hash-router (`routes.ts`), shell, route view, recovery screen, and
  the app-wide keyboard registry (`keymap.ts` + the `?` overlay) that replaced
  the per-component `keydown` effects.
- **`features/tree/`** — the element tree, shared by the editor and the read-only
  explorer: `treeModel.ts` (pure flatten/filter over `MigNode`),
  `treeKeymap.ts`, `TreeView.tsx`, `TreeToolbar.tsx`, `Breadcrumb.tsx`, and
  `layers.ts` (the per-depth layer identity: colour *and* ordinal glyph, never
  colour alone). The tree's rows are **elements only**: an element's rules are
  listed at the bottom of its detail panel (`ConstraintList.tsx`), and
  selecting a rule ref selects its element and opens the rule there.
- **`features/repository/`** — repository upload + read-only message explorer
  (which renders a zero-layer projection, so there is no second tree path).
- **`features/mig/`** — the MIG editor and all MIG-related screens (history,
  compare, merge, trash). The editor's state lives in hooks beside it:
  `useStoredMig` (load, autosave, cross-tab staleness), `useEditorHistory`
  (undo/redo), `useRevisionSnapshots`; the MIG list's in `MigTable` and
  `useMigImport`.
- **`features/search/`** — the ⌘K command palette.
- **`components/ui/`** — shadcn/ui components (Base UI + Tailwind v4, Phosphor icons).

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

- **The projection is the read model.** Every read-side consumer — tree rows,
  detail panels, the Changes panel, diagnostics, instance validation, the
  Markdown/Excel reports, the ISO diff — folds over `MigNode`, and the editor
  computes **one memoized projection per edit**. Don't add a parallel walk of the
  message + overrides; derive from `MigProjection` instead. Its per-field
  `Projected<T>` carries the ISO baseline, the value in force, and the
  ancestor-first stack of layer touches that produced it (`projectedBelow` gives
  the reset baseline). The fold behind it is private to `projectMig.ts`; a view
  of the chain up to one layer is a projection of that prefix — that is how
  per-layer instance validation works.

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
`error` (recovery screen when IndexedDB can't be opened). Routes carrying a MIG
name it by `name:version`; `#<code>` and `#mig/<key>` take an optional
`?path=<node>` that deep-links a node (a rule spells `<element>#<rule>`, and
opens in its element's detail panel).

### Keyboard & accessibility

Shortcuts are registered through `app/keymap.ts` (`useKeymap`), never as
component-local `keydown` effects — the `?` overlay renders the live registry, so
a binding that isn't registered there is undiscoverable. The tree keeps its own
navigation keys in `features/tree/treeKeymap.ts` (roving tabindex, documented
statically in the overlay). Every state-bearing colour needs a non-colour cue:
layer chips carry an ordinal glyph, exclusion is strikethrough + badge, diff
cells carry a glyph plus a screen-reader word.

## Conventions

- Prettier: no semicolons, double quotes, 2-space, width 80, `es5` trailing
  commas. `cn`/`cva` are registered as Tailwind functions for class sorting.
- TS is strict (`strict: true`, target ES2023) with `noUnusedLocals`,
  `noUnusedParameters`, `noFallthroughCasesInSwitch`,
  `noUncheckedSideEffectImports`, `exactOptionalPropertyTypes` (an optional
  property is absent or a value, never an explicit `undefined` — the compile-time
  half of the tri-state rule; a prop or option that really may be passed
  `undefined` says so: `onCancel?: (() => void) | undefined`), and
  `verbatimModuleSyntax` (use `import type` —
  inline `type` specifiers are fine, e.g. `import { useState, type SyntheticEvent }`).
- Import from `@/...` (the `src` alias), not deep relative paths; group external
  packages before internal modules.
- Add shadcn components with `npx shadcn@latest add <name>` (config in
  `components.json`; style `base-mira`, base color neutral, Phosphor icons).
- Keep `core/` free of React/DOM imports so logic stays unit-testable in isolation
  — ESLint enforces it (`no-restricted-imports` under `src/core`).
- ESLint is type-aware for three rules: `no-floating-promises` and
  `no-misused-promises` (which is what gives the `void` convention below its
  meaning), and `consistent-type-imports`.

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

The one thing the build does to a sidecar: it stamps a per-build id into
`dist/sw.js` (`buildStamp` in `vite.config.ts`) and defines the same id as
`__BUILD_ID__` in the app. That is what makes each build's worker a new one; the
worker announces its id, and a tab running another build shows "Reload to
update" (`src/app/appUpdate.ts`).
