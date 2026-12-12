# ISO 20022 MIG Editor — Functional Specification (v2)

> What the product does, independent of how it is built. This was the target
> of the staged v1 → v2 refactoring. The on-disk MIG
> file format is specified in [MIG_FORMAT.md](./MIG_FORMAT.md) (unchanged in
> v2), and the ISO constraint-rule XML grammar in [RULES.md](./RULES.md).
>
> Requirements are tagged **must** (core scope), **should** (target scope,
> may land after first release), or **idea** (candidate, not committed).
> Items marked **(new)** do not exist in v1.

---

## 1. Product overview

A **browser-only, offline-first** tool for exploring ISO 20022 message
definitions (the "e-Repository") and authoring **Message Implementation
Guides (MIGs)** — versioned overlays that constrain a standard message for a
specific use. No backend, no accounts: everything parses, persists, and runs
locally in the browser. The build is a single self-contained HTML file that
also works from disk.

**Primary persona:** a payments/standards analyst at a bank, clearing house
(CSM), or scheme body who maintains implementation rules for messages such as
`pacs.008`.

**Motivating scenario — the rulebook chain.** Community rulebooks tighten each
other in layers: _EPC rulebook → CSM rules → bank community rules → bank
profile_. Each layer is a MIG inheriting from the previous one and stating only
its own deltas. The tool must make it effortless to see, at any element and any
field, **what is in force and which layer put it there**.

Design values, in priority order:

1. **Truthful provenance** — every effective value is attributable to ISO or to
   exactly one MIG layer, and the UI always shows which. (new — v1 only
   distinguished "mine" vs "somewhere above me")
2. **Keyboard-first** — everything reachable and editable without a mouse.
3. **Overview before detail** — the state of a MIG (what changed, where, by
   whom) is visible at a glance, not only by visiting each element.
4. **Files are the contract** — YAML export is canonical, diff-stable,
   git-native, and round-trips losslessly.
5. **Never block, never lose work** — validation is advisory, edits autosave,
   history is append-only.

---

## 2. Domain concepts

- **e-Repository** — the ISO 20022 publication (`.iso20022` XMI, possibly
  zipped) containing business areas, message definitions, data types, code
  sets, message sets, and formal constraint rules.
- **Message definition** — one version of a message, identified by
  `identifier` (`pacs.008.001.08`) within a family `shortCode` (`pacs.008`).
  Its content is a tree of **elements** (including XML attributes and
  choice groups), each with a data type, cardinality, facets
  (length/digits/range/pattern), code list, examples, and constraints.
- **MIG** — a named, versioned overlay on exactly one message definition.
  Human identity is `name:version`; internally each MIG also has a stable id
  so renaming is cheap and references don't break. (new: stable id)
- **Override** — per-element deltas, keyed by the element's path from the
  message root. Every overridable field is **tri-state**:

  | State  | Meaning                                                                    |
  | ------ | -------------------------------------------------------------------------- |
  | absent | inherit from the parent chain, or ISO if no layer sets it                  |
  | `null` | remove the constraint entirely (may be looser than ISO — flagged, allowed) |
  | value  | set this value                                                             |

- **Exclusion** — `maxOccurs: 0` excludes an element (ISO convention; no
  separate flag). Descendants of an excluded element are implicitly excluded.
- **Constraints** — an element carries ISO rules (from the repository), rules
  **added** by a MIG in the chain, and **overlays** on either (definition or
  formal expression replaced, rule disabled/re-enabled, annotations adjusted).
- **Annotations** — MIG-defined custom properties. Two independent name lists
  per MIG (element annotations, constraint annotations); values live on
  overrides and constraints.
- **Parent chain / layers** — a MIG may reference a parent MIG targeting the
  same exact message definition (`messageIdentifier`). The **effective** overlay
  is the chain merged ancestor →
  leaf, leaf winning per field; composites (annotations, added constraints)
  accumulate. The chain members are the MIG's **layers**.
- **Provenance** — for each effective field value, the layer that set it (or
  ISO). Preserved by the merge, not recomputed. (new as a first-class concept)
- **Effective view vs. declared view** — a MIG's declared overrides are what
  it states itself; the effective view includes everything inherited.
- **Revision** — an append-only full snapshot of a MIG with a computed
  one-line change summary.

---

## 3. Functional requirements

### 3.1 Repository management

- **must** Upload an e-Repository (`.iso20022` or `.zip`), parse it
  streaming (no full-file string in memory), persist it locally, and reuse it
  across sessions. Obsolete entries are filtered out.
- **must** Replace ("update") the stored repository at any time without
  touching stored MIGs; MIGs whose message disappears degrade gracefully
  (editor shows a clear notice, data is preserved).
- **must** Browse business areas → message families → versions, and ISO
  message sets, with a text filter.
- **must** Read-only message explorer: full element tree, detail panel with
  type, facets, codes, constraints (including the transpiled formal
  expression), version switcher, export of the message as YAML. The tree lists
  elements only; an element's constraints are listed at the bottom of its
  detail panel (a row shows how many it has).
- **must** Create a MIG from the currently viewed message version.

### 3.2 MIG lifecycle

- **must** Create (name + version, uniqueness enforced), rename/re-version,
  edit description, choose parent MIG, declare annotation name lists.
- **must** Import MIGs from YAML: a single-document file or a multi-document
  stream (one MIG mapping per YAML document; there is no array form); per-file
  error reporting; duplicate handling with the choices _skip / overwrite /
  import as new / merge interactively_.
- **must** Reject an imported MIG that names a rule or an annotation
  `__proto__`, `constructor` or another property every object has — such a
  name cannot key a map, and the entry would be lost without a word. The
  editor refuses the same names (the field reverts, as for a taken name).
- **must** On import, normalize no-op overrides (values equal to their
  inherited/ISO baseline are dropped) — the stored MIG stays minimal.
- **must** Export: single MIG as canonical YAML (schema-ordered,
  diff-stable, round-trippable — [MIG_FORMAT.md](./MIG_FORMAT.md)); bulk
  backup of all MIGs; Markdown and Excel reports (export-only, §3.8).
- **must** Soft delete to a trash (with the MIG's revision history); restore;
  purge; empty trash. Deleting is never silent (confirm), restoring is
  one click.
- **must** Every list of MIGs shows name, version, message, last-modified;
  multi-select for bulk download/export/delete; sortable columns.
- **won't** A MIG's message version is fixed at creation. There is no
  "re-base onto another message version" flow: one was built and removed
  again as more ceremony than the problem warranted. Moving to a new message
  version means authoring a MIG against it — which keeps the published one
  intact and its chain valid, instead of mutating a MIG out from under the
  MIGs that inherit from it.

### 3.3 Hierarchy and provenance ⚠ core of v2

- **must** A MIG may declare one parent targeting the same exact message
  definition (`messageIdentifier`). The parent picker enforces this; an
  incompatible hand-imported reference is preserved and reported as a chain
  diagnostic. Cycles are impossible to create and safely ignored if
  hand-imported. An unresolvable parent reference is preserved, shown as a
  warning everywhere the chain matters, and the effective view reflects the
  resolvable part.
- **must** **(new)** The full chain is visible in the editor as a **chain
  bar**: `ISO pacs.008.001.08 → EPC-SCTInst:2023 → CSM-Rules:1.2 → this MIG`,
  each segment clickable (opens the layer it names — the ISO segment opens the
  message definition, an ancestor opens that MIG) and each layer segment
  hoverable (highlights its contributions in the tree). Each layer gets a
  stable visual identity (color + ordinal chip, never color alone).
- **must** **(new)** Per-field provenance everywhere a value is shown: the
  layer that set the effective value is named (chip/tooltip), and a **layer
  stack** ("blame") view shows the full progression ISO → layer values →
  effective for that field.
- **must** **(new)** Filter the tree by layer: "changes from any layer",
  "my changes only", or one specific ancestor's changes. v1 could not
  distinguish own from inherited in its "only changes" filter.
- **must** Resetting an own override reverts to the inherited baseline (the
  chain's value if any layer sets it, else ISO), and the UI states which of
  the two it will be before the reset.
- **must** Composite accumulation: annotations merge per name; added
  constraints union by name (leaf wins a clash); constraint overlays merge
  per field. A child can disable an inherited rule and a grandchild can
  re-enable it.

### 3.4 Editing

- **must** The editor is a two-pane screen: message tree left, detail panel
  right, detail following tree selection. Edits **autosave**; there is no
  save button. Undo/redo (⌘Z/⌘⇧Z), **should** surviving in-app navigation
  within the session. (new: v1 lost the undo stack on route change)
- **must** Editable per element (applicability driven by the element's base
  type): definition, min/max occurs (max 0 = exclude), min/max length,
  min/max inclusive, total/fraction digits, pattern, allowed values (subset
  of the code list or free values), examples, annotation values.
- **must** Editing keeps the document minimal: committing a value equal to
  its baseline clears the override instead of storing it; emptied overrides
  are pruned.
- **must** Constraints per element: add own rule (name unique within the
  element, definition, optional formal expression in the app's DSL,
  annotation values); edit/rename/disable/delete own rules; overlay
  definition/expression on ISO or inherited rules (tri-state per field);
  disable/re-enable any rule; per-name annotation overlay on inherited rules.
  Rules are managed at the bottom of the selected element's detail panel — an
  accordion whose headers carry each rule's name, origin, enabled state, layer
  chips and actions menu; any number can be open at once (expand/collapse
  all) — not as rows of the tree.
- **must** Expression editing gives immediate advisory feedback: syntax
  errors with position, unknown path warnings against the element's subtree.
- **must** Field-level advisory warnings while editing: loosening vs
  baseline, min/max inversions, invalid regex patterns, and allowed values or
  examples violating effective length/pattern/digit facets. An example is held
  to everything a message-instance value is — the allowed values in force and
  the inclusive range as well as the facets. Allowed-value list membership is
  intentionally not restricted to the inherited/ISO code set; MIGs may
  introduce values outside it. Nothing ever blocks.
- **should** **(new)** Bulk edits: copy an element's overrides to another
  element of the same type. (Bulk subtree exclude/restore shipped and was
  removed again — excluding a branch is one `maxOccurs: 0` edit on its root.)

### 3.5 Changes overview ⚠ core of v2

- **must** **(new)** A **Changes panel** in the editor (toggleable, keyboard
  reachable) listing every effective change of the MIG as a flat, ordered
  list: element, field, ISO → effective value, contributing layer. Groupable
  **by element** or **by layer**; each entry jumps to the tree node (a rule
  entry to its element, with the rule open in the detail panel).
- **must** **(new)** Tree rows say **that** an element changed and by whom,
  rather than color-tint alone: effective cardinality is always shown, plus
  per-layer chips for who contributed. Exclusion renders as struck-through +
  badge (kept from v1). _What_ changed is the detail panel's and the changes
  panel's job — the row's `70→140`-style delta text shipped and was removed
  again as noise.
- **must** The diagnostics banner (consistency findings, §3.6) and the
  changes panel deep-link into the tree.
- **must** Diff any MIG against the ISO baseline (this is what the Markdown
  report renders); diff two MIGs side by side (declared overrides, schema
  order) with field-level copy between them; diff-based merge of an uploaded
  MIG into the current one (take-incoming per field).
- **must** **(new)** All diff surfaces cover **all** override content,
  including constraint overlays — retargeting a rule's expression, disabling
  an ISO rule, switching off an own rule, or annotating either appears in
  compare, merge, and revision summaries, and is copyable between MIGs like
  any other field. v1 compared neither overlays nor a rule's enabled state,
  so an edit burst confined to them was summarized as "No changes".

### 3.6 Validation (always advisory)

- **must** MIG consistency validation: loosenings (min lowered, max raised,
  digits raised, a restriction removed outright, rule disabled), inverted ranges (max < min incl. exclusion
  of a required element), invalid patterns, and examples violating the
  constraints in force (facets, allowed values, inclusive range). A MIG answers
  for every violation of an example it declares itself, and — under inherited
  examples — only for violations its own tightening introduced; anything already
  true below it is its ancestor's finding. Findings are listed in a banner and
  inline on the offending field; loosenings inline only. Allowed values are not
  checked for membership in the inherited/ISO code set.
- **must** One loosening rule for the field warnings, the diagnostics and the
  report's count. It judges the resulting value, not how it was written: the
  value in force against the one a layer below (the parent chain's, or ISO for
  a root MIG; the report compares the whole chain with ISO). "No limit" is the
  loosest value of any restricting field, so a `null` over a limit loosens,
  while a limit set where there was none — or put back where a parent removed
  it — tightens and is silent. Two patterns, and two allowed-values lists, are
  not ordered against each other.
- **must** **Orphan** findings in the same banner: an override on a path
  this message version doesn't have, and an overlay on a rule the element
  doesn't carry. Both are inert rather than wrong, and invisible everywhere
  else — the tree can't show a row for an element that isn't there — so the
  banner is the only place they surface. Only the MIG's _own_ declarations
  are checked; an ancestor's orphans belong to the ancestor. An orphan-path
  finding is not clickable: there is no node to select.
- **must** Remove an orphan from the banner — the only place it can be
  reached, the tree having no node for it. A rule orphan drops just that
  overlay; a path orphan drops the whole entry, inert in full. It is an
  ordinary edit (autosaved, undoable), so it doesn't confirm.
- **must** A **rule-name clash** finding in the same banner: one of the
  MIG's _own_ added rules carries the name of a standard rule of its element
  — imported that way, or left by a newer repository that introduced the
  name. Like an orphan it is reported, not refused. The banner offers **Rename** (the rule keeps its name and takes
  the next free number), the tree being unable to open it: the name selects
  the standard rule. An ordinary, undoable edit.
- **must** Formal constraint expressions in the app's DSL: paths relative
  to the owning element, `and/or`, comparisons, `not()`, `count()`,
  `matches()`, `all-equal()`, `at-least-one()/at-most-one()/exactly-one()`.
  ISO rules are transpiled from their XML (per [RULES.md](./RULES.md)) when
  provably safe, else the rule remains prose-only.
- **must** Message-instance validation: paste or upload a sample XML message,
  validate against the effective MIG (occurrence, exclusion, choice,
  facets, allowed values, attribute rules, enabled constraint expressions);
  violations link into the tree. Indeterminate expressions are skipped, not
  reported as violations.
- **should** **(new)** Validate an instance against any chain layer (not just
  the leaf), to answer "would this message pass the CSM rules alone?".

### 3.7 History, compare, merge

- **must** Every edit session auto-snapshots (debounced) into an append-only
  revision list with a computed one-line summary; history view shows
  revisions newest-first with the diff of each against its predecessor;
  revert (confirmed) restores content as a new revision.
- **must** Compare two same-family MIGs from the MIG list; copy individual
  fields either direction; explicit save/discard with unsaved-changes guard.
- **must** Merge an uploaded duplicate interactively (one-way take-incoming),
  seeded from the import-duplicates dialog.

### 3.8 Reports

- **must** **Markdown**: effective-vs-ISO diff — inheritance chain line,
  warnings (missing parent, loosening count), per changed element a
  field table (ISO / this MIG / change kind) and constraint list.
  **must** **(new)** For an inheriting MIG the table carries a _From_ column
  naming the layer behind each row, and an inherited rule is tagged with the
  layer that contributed it. A MIG with no parent has no layers to name, so
  its report keeps the plain four-column table.
- **must** **Excel**: the whole message tree in document order, one sheet
  per MIG — level, choice, name, XML tag, path, multiplicity, type,
  annotations, provenance (ISO or contributing MIG's name), rules with
  overlay state; fills mirror the in-app palette. The workbook opens on an
  _About_ sheet: each sheet's MIG, version, message and inheritance chain,
  the export date, and a legend of the fills.
- **must** Reports are export-only (never re-imported); YAML remains the
  only round-trip format.

### 3.9 Search & navigation

- **must** Global search palette (⌘K/Ctrl-K): scopes **MIGs**, **Messages**
  and **Overrides**; matches element names, XML tags, definitions, constraint
  names/text, annotation values; results show context (path, business area)
  with highlighted snippets; Enter deep-links to the exact tree node
  (including a specific message version).
- **must** CamelHumps matching everywhere elements are filtered (`InA` →
  `InstructingAgent`), plus case-insensitive substring.
- **must** Tree filter box (`/` to focus) with toggles: show XML tags, hide
  excluded, changes-only (with layer scoping, §3.3). Filtering keeps and
  auto-expands ancestors of matches.
- **must** **(new)** Search by override state: find elements where a given
  field is overridden (e.g. "any maxLength override in the chain"). Two
  surfaces: the tree filter narrows "only changes" to one field _and_ one
  layer within the open MIG's chain; the palette's **Overrides** scope finds
  the same state across every stored MIG.
- **must** Deep links: every screen and selected tree node has a stable URL
  (hash-based) suitable for bookmarks.
- **must** Breadcrumb of the selected element's path, ancestors clickable.
  **(new)**

### 3.10 Keyboard model

- **must** Full tree navigation: ↑/↓, ←/→ (collapse/expand or
  parent/child), Home/End, PageUp/PageDown, Space (toggle), `*` (expand
  subtree), roving tabindex, selection follows focus.
- **must** Lists (MIG table, trash): ↑/↓ with Shift-range extension, Space
  select, Enter open, Delete, Ctrl/⌘-A, Esc clear.
- **must** Editor: ⌘Z/⌘⇧Z undo/redo (suppressed while typing in a field),
  `/` filter, ⌘K search, j/k card navigation on diff screens.
- **must** **(new)** `?` opens a shortcut reference overlay; shortcuts are
  discoverable in tooltips/menus.
- **must** **(new)** Jump keys in the editor: next/previous **changed**
  node (n/p or F8-style), next diagnostic, toggle changes panel.
- **must** All dialogs and menus: Esc closes, focus is trapped and restored,
  arrow keys navigate menu items.

### 3.11 Offline, storage, resilience

- **must** Production build is a **single self-contained HTML file**; a PWA
  manifest + service worker allow installation; zero network requests at
  runtime; all data stays in the browser (IndexedDB).
- **must** A prominent, persistent reminder that data lives only in this
  browser, with one-click full backup (YAML).
- **must** If storage cannot be opened: a recovery screen offering backup
  download, retry, and confirmed full reset; a hidden `#reset` route works
  even when the app cannot boot.
- **must** **(new)** Stored records carry a schema version; v2 migrates v1
  databases in place on first run (MIGs, revisions, trash preserved).
- **should** **(new)** Multi-tab safety: concurrent tabs must not silently
  overwrite each other (last-writer-wins with change notification is
  acceptable; corruption is not).
- **must** Light/dark/system theme; all state-bearing colors have a
  non-color cue (shape, badge, strikethrough).

---

## 4. Non-functional requirements

- **Performance:** parse a full e-Repository (~hundreds of MB unzipped XMI)
  without loading it as one string; opening a message or MIG feels instant
  (< 200 ms projection for a `pacs.008`-sized tree); tree interaction at
  60 fps; recomputation after an edit is incremental or sub-100 ms.
- **Scale:** dozens of MIGs, chains 4–5 deep, messages with thousands of
  nodes, unbounded revision lists (history view stays responsive).
- **Accessibility:** ARIA tree/grid/listbox semantics, full keyboard
  operation (§3.10), visible focus, WCAG AA contrast in both themes.
- **Data safety:** no data leaves the browser; destructive actions are
  confirmed and (for MIGs) recoverable via trash; export offered before
  every reset path.
- **Code quality gates:** typecheck, lint, unit tests on core logic and
  component tests on every interactive surface.

---

## 5. Explicit non-goals

- No backend, sync, collaboration, or accounts.
- No editing of the e-Repository content itself (read-only reference).
- No XSD generation or consumption (idea for later, see §6).
- No WYSIWYG PDF authoring; Markdown/Excel are the report formats.
- No general XML editor; instance validation targets one pasted sample.

---

## 6. Ideas (not committed)

- **XSD export** of the effective MIG (restricted schema) for tooling
  interop.
- **Sample generator**: produce a valid skeleton instance from the effective
  MIG.
- Bundled demo repository subset for first-run onboarding.
- Printable/self-contained HTML report as a third export format.
- Pluggable code-set updates (e.g. external code list spreadsheets).
