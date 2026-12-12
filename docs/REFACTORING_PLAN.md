# Refactoring Plan — v1 → v2 in place

> Staged refactor of the existing codebase toward the v2 target described in
> [FUNCTIONAL_SPEC.md](./FUNCTIONAL_SPEC.md). This replaces the earlier
> from-scratch plan: the audit showed the pain is concentrated in model
> plumbing and one oversized component, while the hard-won logic (YAML
> contract, expression DSL, tri-state semantics, keyboard model, tests) is
> sound — so we keep the app working and refactor under the existing test
> suite instead of rebuilding beside it.
>
> The MIG YAML format ([MIG_FORMAT.md](./MIG_FORMAT.md), `formatVersion: 1`)
> does not change at any stage.
>
> **Amendment (2026-07-04):** before Stage 2 landed, the format itself was
> rebuilt once (pre-ship, no users): files became sorted multi-document YAML
> streams with per-MIG schema ordering and alphabetical annotation maps, the
> array form was removed, and `formatVersion` is now enforced on import. The
> golden corpus was regenerated once for this sanctioned change; the
> no-format-change rule applies from that baseline onward.
>
> **Second amendment (2026-07-05):** the corpus was regenerated once more,
> between Stages 5 and 6 — an exported file no longer opens with `---`
> (`0d95e88`; only the second and later documents of a stream carry the
> marker). Import was unaffected and older files still parse. Nothing since
> has changed the bytes the serializer writes.
>
> **Status (reviewed 2026-12-12 against `ae61538`): complete.** All seven
> stages (0–6) landed on 2026-07-04 and 2026-07-05. This document is now the
> record of that refactor, not a to-do list: the stage bullets are the plan as
> written, the block-quoted notes under each heading say what was actually
> built, and a **Since** note marks where later work has overtaken a stage
> note. Work after the refactor is planned in
> [IMPROVEMENT_PLAN.md](./IMPROVEMENT_PLAN.md); the current architecture is
> described in the root `CLAUDE.md`. (The stage dates in earlier revisions of
> this file read 2026-08-05/06; they were a month off and have been corrected
> to the commit dates.)

---

## 0. Ground rules

- **Always green.** Every stage lands with typecheck, lint, and the full
  test suite passing. No long-lived branches; stages are sequences of small
  commits to `master`.
- **Strangler, not surgery.** New modules land beside old ones; consumers
  move over one by one; the old module is deleted in the same stage — no
  permanent dual paths.
- **Tests are the spec of current behavior.** Existing tests are only
  changed when behavior is *intentionally* changed (each such change is
  called out in the stage), never to "make the refactor pass".
- **Files are the contract.** A golden corpus of v1 YAML exports must
  serialize byte-identically after every stage (Stage 1 creates it).
- Perf budget from Stage 3 on: projecting a `pacs.008`-sized tree < 100 ms;
  tree interaction never re-merges the chain per render.

> **As built:** the second half holds — the editor computes one memoized
> projection per edit. The first half is not what the suite enforces:
> `projectMig.perf.test.ts` asserts 500 ms for a 4-deep chain over 500
> elements, where `pacs.008` has about 2 600. So "the budget holds" in the
> stage notes below means "nothing felt slow", not "measured under 100 ms".
> Sizing that test realistically is IMPROVEMENT_PLAN Stage 5, item 2.

---

## 1. The target model (what we are refactoring *toward*)

Two ideas, introduced in Stages 1–2 and then exploited everywhere:

### 1.1 One field registry

```ts
// core/model/fields.ts
type FieldKey = "definition" | "minOccurs" | "maxOccurs" | "minInclusive"
  | "maxInclusive" | "totalDigits" | "fractionDigits" | "minLength"
  | "maxLength" | "pattern" | "allowedValues" | "examples"

interface FieldSpec<T> {
  key: FieldKey
  label: string                            // "Max length"
  kind: "number" | "string" | "stringList"
  serializationOrder: number               // MIG_FORMAT §4 order
  appliesTo(el: MessageElement): boolean   // base-type applicability
  isoBaseline(el: MessageElement): T | null  // incl. length→min/max fallback
  classify(base: T | null, next: T | null):
    "tightened" | "loosened" | "changed" | "equal"
  render(v: T | null): string              // one display-string impl
}
export const FIELDS: { [K in FieldKey]: FieldSpec<…> }
```

`ElementOverride` stays shape-compatible with v1 (a compile-time assertion
guards it), but every hand-written field list is replaced by a derivation
from `FIELDS`.

> **As built** (`core/model/fields.ts` is authoritative; the sketch above is
> the plan). `FieldSpec` is not generic — values are the one union
> `FieldValue`. There is no `serializationOrder`: the order *is* the order of
> the `FIELD_SPECS` array, from which `FIELDS`, `FIELD_KEYS` and
> `migConstants.ts` derive. There is no `classify`: the spec carries the
> inputs (`tightenDir`, `constraining`, plus `range` for the empty-range
> check and `typeFacet` for the Excel type row) and `diff.ts` does the
> classifying. The compile-time assertion is an exhaustiveness check — every
> `ElementOverride` key is a registry field or one of the three composites.

### 1.2 One provenance-carrying projection

```ts
// core/mig/projectMig.ts
projectMig(message: MessageDefinition, chain: MessageImplementationGuide[]): MigTree

type Layer = { key: string; name: string; version: string; depth: number }
                                          // depth 1 = root ancestor … n = leaf

interface Projected<T> {
  iso: T | null
  effective: T | null
  state: "iso" | "set" | "removed"        // removed = explicit null in force
  source: Layer | null                    // null = ISO; the layer that won
  stack: { layer: Layer; value: T | null }[]  // every layer that touched it,
}                                         // ancestor-first — powers blame UI

interface MigNode {
  path: string                            // canonical xmlPath (v1-identical)
  ordinal: number                         // document order (serialization/diff)
  element: MessageElement                 // ISO base (read-only)
  children: MigNode[]
  fields: { [K in FieldKey]?: Projected<…> }   // only applicable fields
  constraints: ProjectedConstraint[]      // ISO ∪ added, overlays applied,
                                          // one disabled: Projected<boolean>
  excluded: { effective: boolean; source: Layer | null; viaAncestor: boolean }
  annotations: Record<string, Projected<string>>
}
```

The projection is computed **once per edit** (memoized in the editor, keyed
on message + chain revisions), walks the message in document order with a
path→node map built alongside, and cuts recursion on type re-entry (the v1
element graph is a shared DAG). It is a computed view — never stored; the
stored MIG remains the minimal declared overrides exactly as today.

> **As built** (`core/mig/projectMig.ts` is authoritative). The result type
> is `MigProjection`, not `MigTree`: `root`, the `byPath` map, `layers`,
> `leafDepth`, the `chain`, `missingParent` (passed in as a third argument,
> from `resolveParentChain`), the chain's annotation-name lists, and
> `orphans` — override paths this message version doesn't have, each with
> its merged override. `MigNode` also carries `ref`, the structured
> `ElementPath` (Stage 5). `Projected.stack` holds `FieldTouch` entries and
> `projectedBelow(p, depth)` reads the value in force below a layer — the
> detail panel's reset baseline. A `ProjectedConstraint` names the layer
> whose declaration is in force (`declaredBy`) and every layer overlaying it
> (`overlaidBy`). The fold itself (`overrideFold.ts`) is not reachable from a
> projection: it sits in a module-private `WeakMap` for
> `flattenOverridesBelow` alone.

Everything downstream — tree rows, detail panels, changes panel,
diagnostics, instance validation, Markdown/Excel, the ISO diff — becomes a
fold over `MigNode`, replacing v1's ~9 parallel representations.

---

## 2. Stages

### Stage 0 — Guardrails *(S)* ✅ **done 2026-07-04**

> Landed as specified (`fcd46c0`): three golden files under
> `core/mig/__fixtures__/` checked by `serializeMig.golden.test.ts`, and
> `effectiveMig.perf.test.ts` as the merge baseline. No interpretation note
> was written at the time; this one was added in the 2026-12-12 review.

- Golden YAML corpus: check in fixture MIGs (real-shaped, covering nulls,
  annotations, constraint overlays, deep chains) + a test asserting
  byte-identical serialization; runs in `npm test` from now on.
- Perf smoke test for the chain merge + tree flatten on a large fixture
  message, as a baseline to compare Stage 2/3 against.
- **Exit:** corpus test green against current code.

### Stage 1 — Field registry *(M)* ✅ **done 2026-07-04**

> Landed in one commit (`1369a7b`); no interpretation note was written at
> the time, so this one (2026-12-12) records only what the code shows. The
> two helpers are named `fieldBaseline(field, element, inherited)` and
> `fieldValue(field, element, ...layers)`, not `baselineOf` /
> `effectiveValue`. `baseline.ts` was deleted. The import schema's field
> block is typed against `FieldKey` rather than generated from the registry.
> See the §1.1 note for how the spec itself differs from the sketch; later
> stages added to it (`render` in Stage 3, `constraining` in Stage 4).
>
> **Since:** the import schema checks values as well as shape, and reads an
> empty list as absent (`473e0c4`, IMPROVEMENT_PLAN 3.8); `allowedValues:
> null` removes the value restriction outright (`c4f8d3b`).

Replace the ~8 hand-written field lists with derivations from
`core/model/fields.ts`:

| Today | Becomes |
|---|---|
| `migConstants.ts` property orders | derived from `serializationOrder` |
| `baseline.ts` `NUMERIC_FACETS` + `isoNumeric` + `fieldBaseline` | `FIELDS[k].isoBaseline` + one `baselineOf(field, element, inherited)` |
| `migDiff.ts` `NUMERIC_FIELDS`/labels/directions + `numericBaseline` | `FIELDS[k].classify` / `label` / `isoBaseline` |
| `compareMigs.ts` `SCALAR_FIELDS` + labels | derived |
| `validateMig.ts` `numAt` + inline facet lists | `baselineOf` + registry iteration |
| `validateMigImport.ts` zod field block | generated from registry (shape-asserted) |
| `normalizeMig.ts` `SCALAR_OR_LIST_FIELDS` | derived |
| `migXlsx.ts` `TYPE_FACET_KEYS` + `isoFacets` + `withOverride` | derived + shared effective-value helper |
| `MigElementDetail.tsx` per-field applicability sets | `FIELDS[k].appliesTo` |
| `fieldValidation.ts` inline effective-facet closure | shared helper |

Also in this stage (small, enabled by the registry):

- One `effectiveValue(field, element, override)` helper; delete the five
  divergent copies (incl. the duplicated `minLength ?? length` fallback).
- Make `allowedValues`/`examples` officially `string[] | null` in the type
  (the diff and serializer already handle `null`; the zod schema starts
  accepting it — intentional behavior change, format-legal per §5 of the
  format doc).
- **Exit:** all v1 tests + golden corpus pass; the duplicate lists are
  deleted, not deprecated.

### Stage 2 — Provenance projection *(L — the pivotal stage)* ✅ **done 2026-07-04**

> Landed as specified, with two recorded interpretation notes:
> `validateInstance` keeps its `(root, message, effectiveOverrides)` signature
> until Stage 4 — the editor feeds it a memoized flatten of the projection —
> and the read-only Message Explorer renders a **zero-layer projection**
> (`projectMig(message, [])`), so the tree has no dual code path. Added along
> the way (beyond the plan): provenance dots name the specific contributing
> MIG, and `ElementTree.test.tsx` is the tree's first direct unit net (the
> Stage 3 parity baseline).
>
> **Since:** the instance validator did not move in Stage 4. It kept taking a
> flattened override map until 2026-12-11 (`9def4a0`), when it became
> `validateMessageInstance(root, projection)` walking `MigNode`, and its
> separate constraint resolver (`constraints.ts`) was deleted — the last
> consumer to stop reading a flattened map. `ElementTree.test.tsx` was ported
> to `features/tree/TreeView.test.tsx` in Stage 3.

- Implement `projectMig` (§1.2) in `core/mig/`, built on the existing
  chain-resolution (`resolveParentChain` stays). The merge fold records
  `source`/`stack` as it applies each layer — same key-presence semantics,
  now with attribution. Normalize the two disable flags
  (`AdditionalConstraint.enabled` / `ConstraintOverride.disabled`) into one
  `disabled: Projected<boolean>` here; the file format keeps both, adapted
  at (de)serialization only.
- `MigEditor` computes **one memoized projection** instead of two
  unmemoized `effectiveMig` calls + `validateMigConsistency` per render;
  validation reads the projection.
- Move consumers, then delete the old paths:
  - `ElementTree`'s `elementOverrideOrigin`/`constraintsAt`/
    `effectiveOccurs` → read `MigNode` (rows can now name the layer).
  - Detail panels' baseline/`ProvenanceDot` logic → `Projected.stack`
    (tooltips can now say *which* MIG, not "a parent MIG").
  - `migXlsx.provenanceFor` chain re-walk → `Projected.source`.
  - `validateInstance` effective-override reads → projection.
- `effectiveMig()` survives only as a thin wrapper (flatten a projection
  back to a declared-override map) for merge/serialize call sites until
  Stage 4.
- **Exit:** provenance assertions over 3-deep chain fixtures (source, stack,
  null-removal, disable/re-enable, annotation overlays); perf test shows
  editor renders no longer re-merge; golden corpus unchanged.

### Stage 3 — Provenance & overview UX *(L)* ✅ **done 2026-07-05**

> Landed as specified, with interpretation notes: rows were fast enough
> without virtualization (the Stage 0 perf budget holds), so `TreeView` is
> plain rows. `FieldSpec.render` (§1.1's one display-string impl) was pulled
> forward into the registry here — the delta text, blame popover, and Changes
> panel read it for registry-field *values*; deliberately outside it: list
> deltas render as counts, long-text deltas as markers, and non-registry
> values (constraint definitions, annotations) keep local render callbacks.
> Stage 4's diff rendering reuses the registry impl. `ProvenanceDot`/
> `ProvenanceMarker` became `ProvenanceChip` (layer chip + Radix blame
> popover) and `LayerChip`; the chip tooltips keep the v1 "Overridden —
> inherited: …" / "Inherited from …" phrasing. The chain bar leads with a
> ⓪ ISO anchor segment so the chip ordinals have a visible legend. Jump keys
> chosen: `n`/`p` changed node, `d` next diagnostic, `c` changes panel. The
> `?` overlay lists the live keymap registry; the tree's own navigation keys
> stay component-local (`treeKeymap.ts`, roving tabindex) and are documented
> statically in the overlay. `treeFilterMatch` moved into `features/tree/`.
> Enumerated test change: the tint-class assertions in `MigEditor.test.tsx`
> were rewritten against chips/deltas — the tint's replacement is exactly
> this stage's intent.
>
> **Row delta text, removed (2026-07-05).** `elementDeltas` and the row's
> secondary text are gone; the rows keep the effective cardinality, the
> exclusion strikethrough+badge, and the layer chips. The chip already answers
> "did this change, and who changed it", which is what a tree is good at; the
> summaries answered "what changed" a second time, competing for row width with
> the label they annotate, and both the detail panel (with the blame popover)
> and the Changes panel say it in full. `FieldSpec.render` keeps its other
> consumers (blame popover, Changes panel, diff, override search).
>
> **Since** (see IMPROVEMENT_PLAN Stage 2 for the reasoning):
>
> - **Rules are no longer tree rows** (`56bce77`, 2026-12-11). Rows are
>   elements only; an element's rules are listed at the bottom of its detail
>   panel (`ConstraintList.tsx`), a row's chips cover its rules as well, and
>   selecting a rule ref (`<element>#<rule>`) selects the element and opens
>   the rule there. In the filter, a matching rule keeps its *element*.
> - **The Changes panel is a non-modal side sheet**, not a docked side/bottom
>   pane, so its entries select in the tree behind it.
> - **The chain bar** no longer repeats this MIG's name (`55f2a9f`), and its
>   ⓪ ISO segment opens the message in the read-only explorer (`646ae19`).
> - **Undo/redo's "session store"** is module state keyed by MIG key
>   (`editorHistory.ts`, carried across a rename by `moveEditorHistory`),
>   deliberately not persisted; the editor reaches it through
>   `useEditorHistory`.
> - **Virtualization is back on the table.** "Fast enough" was a judgement,
>   not a measurement (see the §0 note): expand-all on `pacs.008` mounts
>   about 2 600 rows. IMPROVEMENT_PLAN 2.2 plans windowing over the existing
>   flat row list.
> - The single-letter jump keys still fire while a dialog or menu is open,
>   and `/` misses on layouts where it is a shifted key (IMPROVEMENT_PLAN
>   2.10, open).

The user-visible payoff; spec §3.3 + §3.5. This is where `ElementTree.tsx`
(960 lines) is **replaced**, not massaged:

- Split into `features/tree/`: `treeModel.ts` (flatten + filter over
  `MigNode`, pure, tested), `treeKeymap.ts`, `TreeView.tsx` (rows,
  virtualized if the perf budget demands), `TreeToolbar.tsx`; shared by the
  read-only explorer (projection without layers). `Field`/`DetailPanel`
  move to `components/ui/`.
- **Layer identity:** palette assigned by chain depth — color + numbered
  chip (⓪ ISO, ①②③ … ancestors, ★/last = this MIG), never color alone.
- **Chain bar** in the editor header: `EPC:2023 → CSM:1.2 → this MIG`;
  segments clickable (open that MIG) and hoverable (highlight that layer's
  contributions); missing-parent segment rendered as a warning chip.
- **Rows:** replace the green/blue text tint with per-row layer chips +
  delta text (`[1..1]→[0..0]`, `70→140`, `+2 rules` — the delta text
  **removed again**, see the stage note above); keep strikethrough+badge for
  exclusion (that part of v1 worked).
- **Blame popover** on every `ProvenanceDot` (now a layer chip): the
  `Projected.stack` rendered as ISO → layer values → effective.
- **Changes panel:** toggleable side/bottom panel listing all
  `state !== "iso"` entries (element · field · ISO → effective · layer),
  grouped by element or by layer, entries jump to the tree.
- **Filters:** "changes only" gains layer scoping (all / mine / specific
  ancestor).
- **Keyboard:** `app/keymap.ts` registry replacing per-component `keydown`
  effects (the `/`-focus effect exists 3× today); adds `?` shortcut
  overlay, next/previous-changed-node, next-diagnostic, toggle-changes-panel.
  Undo/redo stacks move to a session store so they survive navigation and
  rename (today a rename discards them via remount).
- **Exit:** spec §3.3/§3.5 must-items demoable; component tests for chips,
  blame stack, layer filter, keymap; old `ElementTree.tsx` deleted.

### Stage 4 — One diff engine *(M)* ✅ **done 2026-07-05**

> Landed as specified, with interpretation notes. The projection mode is
> `diffProjection(projection)` — a projection against the ISO baseline it
> already carries — because that is what both Stage-4 consumers need; a
> two-projection `diffProjections(a, b)` was deferred to Stage 6's re-base
> assistant, and removed along with it. The declared mode is `diffOverrides(a, b, {order, nameFor})` over
> `ElementOverrides` maps rather than whole MIGs, so `sameMessage` moved into
> `MigCompare`, its only consumer. `FieldChange` carries **two**
> classifications: presence-level `kind` (added/removed/changed), which the
> side-by-side screens tint by, and registry-driven `direction`
> (tightened/loosened), which only the ISO report needs — one field couldn't
> serve both without breaking one of them. `DiffSide` distinguishes the two
> readings of `null`: `cleared` (a document stores an explicit null) versus
> `unset` (nothing constrains the field). Constraints are whole-entry
> everywhere: the ISO report gets a structured `ConstraintReport[]` per path,
> the declared diff gets `constraint`/`constraintOverride` refs that
> `applyFieldCopy` can copy across. `FieldSpec.constraining` was added to the
> Stage 1 registry — the engine needs to know which removals loosen and which
> list fields compare as sets. Deliberately left alone: `collectChanges` in
> `features/tree/`, which is a display enumeration already folding over
> `MigNode` (the target shape), not a fourth engine. `effectiveMig()` retired
> here as Stage 2 promised; `resolveParentChain` and `mergeOverrides` stay.
>
> Behaviour changes beyond the two enumerated below, all falling out of
> classifying against the registry instead of by hand: a constraint annotation
> stored as `null` no longer compares equal to an absent one (v1 collapsed
> them, against the tri-state rule); an added constraint's own `enabled: false`
> counts as part of its entry; a cleared enumeration reads "any" rather than
> "none"; an element whose overrides turn out to change nothing no longer emits
> an empty report section; a cleared `definition` reads as removed rather than
> as a change to the empty string; `examples` and orphan rows read
> added/removed rather than "changed"; orphan paths sort deterministically. A
> changed `pattern` deliberately keeps v1's presence classification — two
> regexes can't be ordered, so only its removal is detectable as a loosening.

- `core/mig/diff.ts`: a projection mode (`diffProjection`, against the ISO
  baseline — see the note; the two-projection `diffProjections(a, b)` is
  Stage 6's) + a declared-overrides mode (`diffOverrides`), producing one
  structured `FieldChange` (data, not pre-rendered strings; rendering via
  `FIELDS[k].render`).
- Re-plumb: `migDiff.ts` (Markdown/ISO diff), `compareMigs.ts`
  (compare/merge screens — `FieldRef`/`applyFieldCopy` keep working),
  `revisions.summarizeChange`, `MigHistory` — then delete the three old
  engines.
- **Intentional behavior changes:** constraint-overlay changes now appear
  in compare, merge, and revision summaries (v1 blind spot); Markdown
  report rows name the contributing layer.
- **Exit:** diff parity tests vs v1 outputs for non-overlay cases; new
  tests for the overlay cases; golden corpus unchanged.

### Stage 5 — Identity, paths, storage v3 *(M/L, the only stage with data migration)* ✅ **done 2026-07-05**

> Landed as specified, with interpretation notes. The file/storage split is
> explicit in the type system: `MigDocument` (no id, parent by `name:version`)
> versus `MessageImplementationGuide` (`id`, parent by `ParentRef`), meeting
> only in `core/mig/migDocument.ts` — so the serializer takes documents and the
> golden corpus never moved. A parent link is `{kind:"id"}` once resolved and
> `{kind:"key"}` while it isn't, which is how an imported child whose parent
> hasn't arrived yet keeps its link (and heals when it does); an import that
> overwrites a stored MIG takes over its id, so history and children survive.
> `ConstraintRef`'s namespace separator is `#` — an XML tag can't contain one,
> so `parseNodeRef` splits element from rule lexically; this changes constraint
> node ids and `?path=` deep links (`/Doc/Amt/Rule` → `/Doc/Amt#Rule`), the one
> user-visible break, and pre-ship there is nothing to migrate. `ElementPath`
> keeps `isAttribute` per step because the canonical string — being the on-disk
> override key — cannot encode it. Storage keeps its four out-of-line-keyed
> stores rather than recreating them, so v3 only changes what the keys *are*
> plus two indexes: the migration can then run as plain data operations inside
> the `versionchange` transaction, whose all-or-nothing abort *is* the
> "keep v2 until v3 verifies" guarantee (no shadow stores needed). Revision
> records are keyed `[migId, seq]`, not by `Revision.id`, because seq is the
> only ordering that sorts correctly; `saveRevisions` became `appendRevisions` /
> `replaceRevisions` so an edit writes one record instead of the whole list, and
> `loadLatestRevisionTimes` now takes the MIG ids to look up. Multi-tab: `rev`
> is per-record and restarts if the record is deleted and rewritten, which is
> enough to tell "a write I haven't seen" from one this tab made. `renameMig`
> lost `reparented`/`oldKey`/`newKey`, and `renameRevisions` is gone.
>
> Deliberately left alone: `formatVersion` was already read on import (the
> pre-Stage-2 format rebuild did it); the expression DSL's operand/path types
> did **not** tighten onto `ElementPath` — its paths are *relative* to a context
> node, a different thing from the absolute paths this stage typed, and forcing
> them together would have muddied both.
>
> **Since:** two of this stage's pieces are thinner than the bullets and the
> note above suggest.
>
> - **`ConstraintRef` is not a type any more.** The interface was removed as
>   dead code (`ea6c281`); the namespace is carried by the spelling —
>   `constraintPath` writes `<element>#<rule>`, `parseNodeRef` reads it back
>   as a `NodeRef`.
> - **`rev` is written and announced, but nothing reads it.** `saveMig` bumps
>   it and every `BroadcastChannel` message carries it; the editor's
>   stale-in-another-tab flag works from the message arriving at all (a
>   channel never delivers to the tab that posted). So the "tell a write I
>   haven't seen from one this tab made" reasoning describes the channel, not
>   the stamp. It is kept as the likely reader for the trash-restore race
>   (IMPROVEMENT_PLAN 3.4).
> - Open and upgrade still have no `onblocked` / `onversionchange` handling,
>   so the next schema bump can leave a tab on the old build blocking the new
>   one (IMPROVEMENT_PLAN 3.11) — a precondition for any v4 migration.
> - The migration test builds its v1 and v2 databases in the test rather
>   than loading a dump of a real one, and since `dbb25e7` also covers a
>   transform that fails midway (the database reads back at version 2).

- **Stable MIG id:** `id` (UUID) becomes the storage key; `name:version`
  stays the human identity (URLs, YAML, uniqueness); parent links by id in
  storage, `name:version` in files. `renameMig`'s re-key/reparent/move-
  history dance collapses to one record update.
- **Structured paths:** `ElementPath` (steps with element/attribute kind) +
  interned canonical string; `ConstraintRef` as its own type (ends the
  `path/ConstraintName` namespace collision); walkers stop re-deriving
  paths by concatenation — the projection's path map is the lookup.
  Serialized form stays byte-identical.
- **Storage v3:** `db.ts` gains multi-store atomic transactions;
  `revision` store explodes per-revision records (`[migId, revisionId]`)
  so `loadLatestRevisionTimes` stops reading every history; per-record
  `schemaVersion`; `formatVersion` is **read** on YAML import (unknown
  newer → clear error instead of silent stripping); `BroadcastChannel` +
  monotonic `rev` stamp for multi-tab safety.
- **Migration:** `onupgradeneeded` v2→v3 transform (mint ids, resolve
  parent links, explode revisions, stamp versions); v2 stores kept until
  the v3 write verifies; recovery screen offers backup first. Tested
  against a fixture dump of a real v1 database.
- **Exit:** migration fixture test; rename is a single transaction; all
  cross-store flows (trash/restore/import) atomic.

### Stage 6 — Remaining spec features & polish *(M)* ✅ **done 2026-07-05**

> Landed as specified except item 5, which was declined on its own terms (see
> below). Item 1, the **re-base assistant**, and the bulk-subtree half of item 4
> were built as specified and then **removed again on 2026-07-05** — see the
> notes at the end of this stage. Interpretation notes:
>
> **Override-state search** landed on two surfaces with different scopes, because
> they answer different questions. The tree filter has the resolved chain in
> hand, so it does the real layer scoping (`buildFilter`'s `changes` argument
> became a `ChangesFilter` — scope *and* field); a field query never keeps a
> constraint row, since a rule is not a registry field. The ⌘K **Overrides**
> scope is declaration-scoped across all MIGs — every MIG of a chain searched in
> its own right, so a rulebook's override surfaces under the rulebook's name
> instead of once per descendant — and it walks declared override paths rather
> than the message tree, which is what keeps it cheap enough to run per keystroke.
>
> **Per-layer instance validation** reads "at layer *d*" as the chain up to and
> including *d*: a rulebook inherits the ones above it, so that is what "would
> this pass the CSM rules alone?" means. ⓪ ISO is the chain with no layers.
> `flattenEffectiveOverrides` was retired here — `flattenOverridesBelow` above the
> leaf is the same thing, and the dialog was its last consumer.
>
> **Bulk subtree** edits were asymmetric by design: excluding was one
> `maxOccurs: 0` (ISO's convention already removes the descendants, so writing 0
> on each would bloat the document without saying anything new), while restoring
> was the sweep that cleared an over-eager exclusion pass. Only this MIG's own
> overrides were touched. They were **removed again on 2026-07-05** — see the
> note at the end of this stage. The **breadcrumb** lives in `TreeView`, so the
> read-only explorer gets it too.
>
> Audit fixes beyond the sweep itself: search deep links to constraint nodes were
> still spelled with `/` (a Stage-5 leftover — `hitTargetPath` now uses
> `constraintPath`); diff cells carried their change kind in colour alone and now
> add a glyph plus a screen-reader word; the palette's scope switcher was a
> `tablist` with no tabpanel and no arrow keys, and became a `radiogroup`.
>
> One latent bug surfaced while building the re-base assistant, fixed at its
> source and outliving it: `normalizeMig` took its inherited baseline from the
> *parent's* freshly-resolved chain, and a hand-imported cycle puts the MIG
> itself back into that chain — the cycle guard trips one step too late. The MIG
> then normalized against its own overrides and lost every field its parent
> didn't also set. Import has always been exposed to this. A MIG can never
> legitimately inherit from itself, so the chain now excludes it outright.
>
> **Re-base, removed (2026-07-05).** The assistant shipped and was then deleted
> whole — `core/mig/rebase.ts`, `features/mig/MigRebase.tsx`, the
> `#rebase/<name:version>` route, and `diff.ts`'s `diffProjections` (its only
> caller, so the diff engine is back to two entry points). The feature was
> sound in isolation and wrong in the large: a MIG's message version is really a
> property of its *chain*, since `eligibleParents` only pairs MIGs on the same
> message and `projectMig` folds a whole chain against one `MessageDefinition`.
> Re-base could move one MIG out of that agreement and only *warn* about the
> parent and children it stranded — and making it correct meant either forking
> the MIG or cascading the move over every descendant, both more machinery than
> the problem justified. Moving to a new message version is now just authoring a
> MIG against it: the published one stays intact and its chain stays valid.
> `isBaselineNoOp` went back to module-private with `normalizeMig` its only
> caller. Orphaned override paths are still detected — see the diagnostics
> banner — they just aren't a migration flow.
>
> **Bulk subtree exclude/restore, removed (2026-07-05).** `core/mig/subtree.ts`
> and the detail panel's two buttons are gone. Excluding a branch was never more
> than `maxOccurs: 0` on its root — the field edit the detail panel already
> offers — so the action bought a label, not a capability; and the restore sweep
> existed mainly to undo exclusions the action itself made easy to scatter.
> Nothing else consumed the module, and the semantics it relied on are ISO's,
> not ours: `maxOccurs: 0` still removes an element and everything beneath it,
> and the projection still reads that as `ProjectedExclusion.viaAncestor`.
>
> **Since:**
>
> - **Per-layer instance validation projects the prefix** (`9def4a0`): the
>   dialog calls `projectMig(message, chain.slice(0, depth))` and validates
>   against that, instead of flattening the fold below a layer.
>   `flattenOverridesBelow` survives with one caller, `validateMig.ts`, for
>   the inherited view a consistency check compares against.
> - **Override-state search in the tree:** with rules out of the tree (see
>   Stage 3), "a field query never keeps a constraint row" now reads "a field
>   query never matches a rule", so it cannot keep an element on a rule's
>   account.
> - **Item 5 was reopened, then postponed.** "Nothing warrants it" was said
>   before anyone measured: the repository is one ~83 MB record, deserialised
>   in full on every start, even for the MIG list (IMPROVEMENT_PLAN 5.2). The
>   async-accessor cost named below is still the reason it waits, along with
>   the missing `onblocked` handling (Stage 5 note). What did land instead:
>   the upload parses and writes in a Worker (`2fd1cbd`).
> - **An explicit exclude action is proposed again** (IMPROVEMENT_PLAN 2.7) —
>   one action on one element, still `maxOccurs: 0` underneath, because users
>   don't find the field edit. Not the subtree sweep removed here.

In value order, each independent:

1. **Re-base assistant** (spec §3.2): move a MIG to another message
   version; interactive orphan/changed-baseline resolution. — **removed
   again**, see the stage note above.
2. **Override-state search** (spec §3.9): "elements where maxLength is
   overridden", scoped by layer — a query over the projection, surfaced in
   the ⌘K palette and tree filter.
3. Per-layer instance validation (spec §3.6 should).
4. Breadcrumb for the selected node; bulk subtree exclude/restore — the
   latter **removed again**, see the stage note above.
5. Repository storage split (per-message records instead of one blob) —
   **optional**, only if repo size/perf warrants; the projection API
   already hides where messages come from. — **declined.** Nothing warrants
   it: the Stage 0/3 perf budgets hold, and the premise doesn't. Every
   consumer (`resolveMessage`, `searchMessages`, `makePathOrderResolver`,
   the screens) takes `ERepository` as a plain in-memory value, so
   per-message records would only pay off behind an *async* accessor —
   which would ripple through all of them for no measured gain. Revisit
   only with a real repository that hurts.
6. Accessibility + PWA/offline audit; docs refresh (CLAUDE.md architecture
   map updated to the post-refactor module layout).

---

## 3. What is intentionally *not* touched

- The YAML file format and serializer contract (guarded by the corpus).
- The expression DSL (`core/mig/expression/`) — lexer, parser, evaluator,
  ISO transpiler port unchanged. (Stage 5 planned to tighten its operand/path
  types onto the new `ElementPath`; it didn't — DSL paths are *relative* to a
  context node, which is not what `ElementPath` models. See the stage note.)
- The typed hash router and route shapes. Deep links keep working, except
  that Stage 5 moved constraint nodes into their own namespace, so a
  `?path=` link to a *rule* now spells `<element>#<rule>`. (Stage 6 added
  one route, `#rebase/<name:version>`, and later removed it again; existing
  shapes are untouched.)
- Tri-state override semantics and key-presence merging.
- Advisory-only validation philosophy; autosave; append-only revisions.
- The e-Repository SAX parser (Stage 6 item 5 could have re-shaped its
  *output* storage, not its parsing — and was declined). After the refactor
  the parser moved into a Worker and gained an empty-upload check; its
  parsing is otherwise as it was.

The same list holds after the refactor, with the exceptions the amendments
and **Since** notes record: the leading `---`, rule deep links, and the
expression engine's per-run compile caches (IMPROVEMENT_PLAN Stage 5), which
changed its speed and not its language.

## 4. Risks

| Risk                                         | Mitigation |
|----------------------------------------------|---|
| Refactor stalls half-way, leaving two models | Strangler rule: every stage deletes what it replaces; no stage ends with dual paths |
| Projection perf regression on huge messages  | Stage 0 perf baseline; memoize per edit; structural sharing on re-project; virtualize rows if needed |
| Behavior drift hidden by test edits          | Intentional changes are enumerated per stage (1: nullable lists; 4: overlay diffs, layer names in Markdown); any other test edit is a red flag in review |
| Storage migration bugs                       | Stage 5 keeps old stores until verify; backup path first; fixture-dump test |
| Layer palette unreadable for deep chains     | Chips carry ordinals and names, color is redundant by design; >5 layers falls back to neutral chips + names |

**How they turned out.** No stage ended with dual paths; the one consumer
that outlived its stage was the instance validator (Stage 2 note). The
projection is memoized per edit, but neither *structural sharing on
re-project* nor row virtualization was built, and the perf test is too small
to say whether they are needed (§0 note). The behaviour changes that went
beyond the two enumerated here are listed in the Stage 3 and 4 notes; whether
any other test edit slipped through was not re-audited. The migration ran
inside the `versionchange` transaction rather than beside kept-old stores
(Stage 5 note). The palette falls back to neutral chips beyond five
ancestors, as planned (`features/tree/layers.ts`).
