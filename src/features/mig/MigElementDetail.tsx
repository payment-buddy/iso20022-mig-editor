import { type ReactNode } from "react"
import { WarningIcon } from "@phosphor-icons/react"
import type { ElementOverride } from "@/core/types/types"
import {
  createExampleValidator,
  createValueValidator,
  patternWarning,
  rangeWarning,
} from "@/core/mig/fieldValidation"
import { looseningWarning } from "@/core/mig/loosening"
import {
  effectiveOverrideAt,
  projectedBelow,
  touchedAt,
  type Layer,
  type MigNode,
} from "@/core/mig/projectMig"
import {
  arraysEqual,
  FIELDS,
  type FieldKey,
  type FieldValue,
  type NumericFieldKey,
} from "@/core/model/fields"
import { EditableList } from "@/components/ui/editable-list"
import { InlineEdit } from "@/components/ui/inline-edit"
import { DetailPanel, Field } from "@/components/ui/detail-panel"
import { ProvenanceChip } from "./ProvenanceChip"
import { ResetButton } from "./ResetButton"

/**
 * A min/max pair of numeric fields, side by side. The columns are capped
 * rather than half the panel each: the values are a few digits, so on a wide
 * panel a half-width column leaves the second field stranded far from the
 * first. Below twice the cap they share the width evenly, as before.
 */
const PAIR_GRID = "grid grid-cols-[repeat(2,minmax(0,14rem))] gap-3"

/**
 * Element detail/edit panel for the MIG Editor. Read-only
 * identity fields plus editable override fields, each carrying its layer chip
 * with the blame popover (ISO → layer values → effective, from the
 * projection's touch stack) and an overridden flag + reset-to-inherited
 * affordance. The element's rules close the panel — `constraints`, the
 * tree's `ConstraintList`.
 */
export function MigElementDetail({
  node,
  leafDepth,
  layers,
  propertyNames,
  onSet,
  onClear,
  constraints,
}: {
  /** The projected element — ISO base plus every layer's touches. */
  node: MigNode
  /** The edited MIG's chain depth; its touches read as "overridden here". */
  leafDepth: number
  /** The projection's chain layers — chip identities for the blame popovers. */
  layers: Layer[]
  /** Declared MIG-level annotation names (managed in the metadata block). */
  propertyNames: string[]
  /** Persist one override field. */
  onSet: <K extends keyof ElementOverride>(
    field: K,
    value: ElementOverride[K]
  ) => void
  /** Drop one override field (back to inherited). */
  onClear: (field: keyof ElementOverride) => void
  /** The element's rule list, rendered at the bottom of the panel. */
  constraints?: ReactNode
}) {
  const { element, path } = node
  // Key-presence, not truthiness: a stored `null` still counts as set — a
  // leaf-depth touch in the projected stack is exactly that.
  const has = (field: FieldKey) => {
    const p = node.fields[field]
    return p !== undefined && touchedAt(p, leafDepth)
  }
  // The baseline a field shows and resets to — the value in force below this
  // MIG (classic `fieldBaseline` conventions: an inherited `definition: null`
  // reads as the empty string; a corrupt non-number falls back to ISO).
  const baselineOf = (field: FieldKey): FieldValue => {
    const p = node.fields[field]
    if (!p) return null
    const b = projectedBelow(p, leafDepth)
    if (b.state === "iso") return p.iso
    if (field === "definition") return b.value ?? ""
    if (
      FIELDS[field].kind === "number" &&
      b.value !== null &&
      typeof b.value !== "number"
    )
      return p.iso
    return b.value
  }
  /** The field's layer chip + blame popover (nothing for an ISO original). */
  const chipFor = (
    field: FieldKey,
    render?: (v: FieldValue) => string
  ): ReactNode => {
    const p = node.fields[field]
    if (!p) return null
    return (
      <ProvenanceChip
        projected={p}
        layers={layers}
        leafDepth={leafDepth}
        render={(v) => (render ?? FIELDS[field].render)(v as FieldValue)}
        label={FIELDS[field].label}
      />
    )
  }
  /** What a reset restores, as the field's chip spells it. */
  const resetTo = (
    field: FieldKey,
    render?: (v: FieldValue) => string
  ): string => (render ?? FIELDS[field].render)(baselineOf(field))
  // Per-field state for a numeric facet: baseline (inherited-or-ISO),
  // own-override flag, and the effective value in force.
  const numField = (field: NumericFieldKey) => {
    const baseline = baselineOf(field) as number | null
    const overridden = has(field)
    const raw = node.fields[field]?.effective
    return {
      baseline,
      overridden,
      effective: overridden ? (typeof raw === "number" ? raw : null) : baseline,
    }
  }

  // Definition (text). Inherited-or-ISO baseline.
  const defOverridden = has("definition")
  const defBaseline = baselineOf("definition") as string
  const defEffective = defOverridden
    ? ((node.fields.definition?.effective as string | null) ?? "")
    : defBaseline
  const commitDefinition = (text: string) =>
    text === defBaseline ? onClear("definition") : onSet("definition", text)

  // Numeric facets (occurs / length / inclusive / digits). The registry folds
  // an exact `length` into the min/max-length baselines.
  const minOccurs = numField("minOccurs")
  const maxOccurs = numField("maxOccurs")
  const minLength = numField("minLength")
  const maxLength = numField("maxLength")
  const minInclusive = numField("minInclusive")
  const maxInclusive = numField("maxInclusive")
  const totalDigits = numField("totalDigits")
  const fractionDigits = numField("fractionDigits")

  // Loosening / range warnings (advisory). A field this MIG doesn't override
  // sits at its baseline, so it can't loosen — which is also why a reset never
  // leaves a warning behind.
  const loosenWarn = (
    field: NumericFieldKey,
    {
      baseline,
      effective,
    }: { baseline: number | null; effective: number | null }
  ) => looseningWarning(field, baseline, effective)
  const minOccursWarn = loosenWarn("minOccurs", minOccurs)
  // Any max occurs below min occurs is flagged — including `maxOccurs: 0`
  // (exclusion) while min still requires the element. Set min occurs to 0 too for
  // a clean exclusion.
  const maxOccursWarn =
    rangeWarning("Occurs", minOccurs.effective, maxOccurs.effective) ??
    loosenWarn("maxOccurs", maxOccurs)
  const minLengthWarn = loosenWarn("minLength", minLength)
  const maxLengthWarn =
    rangeWarning("Length", minLength.effective, maxLength.effective) ??
    loosenWarn("maxLength", maxLength)
  const minInclusiveWarn = loosenWarn("minInclusive", minInclusive)
  const maxInclusiveWarn =
    rangeWarning("Inclusive", minInclusive.effective, maxInclusive.effective) ??
    loosenWarn("maxInclusive", maxInclusive)
  const totalDigitsWarn = loosenWarn("totalDigits", totalDigits)
  const fractionDigitsWarn = loosenWarn("fractionDigits", fractionDigits)

  // Base-type applicability comes from the field registry.
  const showLength = FIELDS.minLength.appliesTo(element)
  const showInclusive = FIELDS.minInclusive.appliesTo(element)
  const showDigits = FIELDS.totalDigits.appliesTo(element)
  const showPattern = FIELDS.pattern.appliesTo(element)

  // Pattern (regex text). Empty means "no pattern" (null = remove the constraint).
  const patternOverridden = has("pattern")
  const basePattern = baselineOf("pattern") as string | null
  const patternEffective = patternOverridden
    ? ((node.fields.pattern?.effective as string | null) ?? "")
    : (basePattern ?? "")
  const patternWarn =
    patternWarning(patternEffective || null) ??
    looseningWarning("pattern", basePattern, patternEffective || null)
  const commitPattern = (text: string) => {
    const value = text === "" ? null : text
    if (value === basePattern) onClear("pattern")
    else onSet("pattern", value)
  }

  // A stored explicit `null` list ("remove the restriction", MIG_FORMAT §5) —
  // shown as an empty list; an empty-list commit must PRESERVE it rather than
  // clear back to inheriting. "Reset" is the way out of it.
  const listRemoved = (field: "allowedValues" | "examples") =>
    has(field) && node.fields[field]?.state === "removed"

  // Allowed values (enumerated). Baseline is the inherited list, else the ISO code set.
  const showAllowedValues = FIELDS.allowedValues.appliesTo(element)
  const baseAllowedValues =
    (baselineOf("allowedValues") as string[] | null) ?? []
  const allowedOverridden = has("allowedValues")
  const effectiveAllowed = allowedOverridden
    ? ((node.fields.allowedValues?.effective as string[] | null) ?? [])
    : baseAllowedValues
  const allowedWarn = looseningWarning(
    "allowedValues",
    baseAllowedValues,
    effectiveAllowed
  )
  const commitAllowed = (values: string[]) => {
    if (values.length === 0 && listRemoved("allowedValues")) return
    // Empty or back-to-inherited means "no override"
    if (values.length === 0 || arraysEqual(values, baseAllowedValues))
      onClear("allowedValues")
    else onSet("allowedValues", values)
  }

  // Examples (simple types only).
  const showExamples = FIELDS.examples.appliesTo(element)
  const baseExamples = (baselineOf("examples") as string[] | null) ?? []
  const examplesOverridden = has("examples")
  const effectiveExamples = examplesOverridden
    ? ((node.fields.examples?.effective as string[] | null) ?? [])
    : baseExamples
  const commitExamples = (values: string[]) => {
    if (values.length === 0 && listRemoved("examples")) return
    if (values.length === 0 || arraysEqual(values, baseExamples))
      onClear("examples")
    else onSet("examples", values)
  }

  // Both lists are validated against the effective (inherited + own) constraints,
  // so an inherited one still applies — the projection's merged override for this
  // path is what they read.
  const effectiveOverride = effectiveOverrideAt(node)
  // An allowed value answers to the facets only (its list is deliberately not
  // held to the inherited/ISO one); an example answers to everything, since it
  // claims to be a value the message could carry.
  const validateValue = createValueValidator(element, effectiveOverride)
  const validateExample = createExampleValidator(element, effectiveOverride)

  // Custom property values this MIG sets itself (leaf-depth touches).
  const customValues: Record<string, string> = {}
  for (const [name, p] of Object.entries(node.annotations)) {
    const touch = p.stack.find((t) => t.layer.depth === leafDepth)
    if (touch?.value != null) customValues[name] = touch.value
  }
  const setCustomValue = (name: string, value: string) => {
    const next = { ...customValues }
    if (value.trim() === "") delete next[name]
    else next[name] = value
    if (Object.keys(next).length === 0) onClear("annotations")
    else onSet("annotations", next)
  }

  const summarizeList = (v: FieldValue) => summarize((v as string[]) ?? [])

  return (
    <DetailPanel label="Element details">
      <div className="font-medium">{element.name}</div>
      <Field label={element.isAttribute ? "XML attribute" : "XML tag"}>
        <code className="text-xs">{element.xmlTag}</code>
      </Field>
      <Field label="XML path">
        <code className="text-xs">{path}</code>
      </Field>
      <Field label="Type">
        {element.type}
        {element.baseType && (
          <span className="text-muted-foreground"> ({element.baseType})</span>
        )}
      </Field>

      <OverrideRow
        label="Definition"
        overridden={defOverridden}
        provenance={chipFor("definition")}
        resetTo={resetTo("definition")}
        onReset={() => onClear("definition")}
      >
        <InlineEdit
          value={defEffective}
          onCommit={commitDefinition}
          ariaLabel="Definition"
          placeholder="Add a definition…"
          multiline
        />
      </OverrideRow>

      <div className={PAIR_GRID}>
        <NumberOverrideField
          label="Min occurs"
          ariaLabel="Min occurs"
          baseline={minOccurs.baseline}
          overridden={minOccurs.overridden}
          provenance={chipFor("minOccurs")}
          resetTo={resetTo("minOccurs")}
          warning={minOccursWarn}
          effective={minOccurs.effective}
          allowNull={false}
          emptyLabel="0"
          onSet={(v) => onSet("minOccurs", v)}
          onClear={() => onClear("minOccurs")}
        />
        <NumberOverrideField
          label="Max occurs"
          ariaLabel="Max occurs"
          baseline={maxOccurs.baseline}
          overridden={maxOccurs.overridden}
          provenance={chipFor("maxOccurs")}
          resetTo={resetTo("maxOccurs")}
          warning={maxOccursWarn}
          effective={maxOccurs.effective}
          allowNull
          emptyLabel="unbounded"
          onSet={(v) => onSet("maxOccurs", v)}
          onClear={() => onClear("maxOccurs")}
        />
      </div>

      {showLength && (
        <div className={PAIR_GRID}>
          <NumberOverrideField
            label="Min length"
            ariaLabel="Min length"
            baseline={minLength.baseline}
            overridden={minLength.overridden}
            provenance={chipFor("minLength")}
            resetTo={resetTo("minLength")}
            warning={minLengthWarn}
            effective={minLength.effective}
            allowNull
            emptyLabel="none"
            onSet={(v) => onSet("minLength", v)}
            onClear={() => onClear("minLength")}
          />
          <NumberOverrideField
            label="Max length"
            ariaLabel="Max length"
            baseline={maxLength.baseline}
            overridden={maxLength.overridden}
            provenance={chipFor("maxLength")}
            resetTo={resetTo("maxLength")}
            warning={maxLengthWarn}
            effective={maxLength.effective}
            allowNull
            emptyLabel="none"
            onSet={(v) => onSet("maxLength", v)}
            onClear={() => onClear("maxLength")}
          />
        </div>
      )}

      {showInclusive && (
        <div className={PAIR_GRID}>
          <NumberOverrideField
            label="Min inclusive"
            ariaLabel="Min inclusive"
            baseline={minInclusive.baseline}
            overridden={minInclusive.overridden}
            provenance={chipFor("minInclusive")}
            resetTo={resetTo("minInclusive")}
            warning={minInclusiveWarn}
            effective={minInclusive.effective}
            allowNull
            integer={false}
            emptyLabel="none"
            onSet={(v) => onSet("minInclusive", v)}
            onClear={() => onClear("minInclusive")}
          />
          <NumberOverrideField
            label="Max inclusive"
            ariaLabel="Max inclusive"
            baseline={maxInclusive.baseline}
            overridden={maxInclusive.overridden}
            provenance={chipFor("maxInclusive")}
            resetTo={resetTo("maxInclusive")}
            warning={maxInclusiveWarn}
            effective={maxInclusive.effective}
            allowNull
            integer={false}
            emptyLabel="none"
            onSet={(v) => onSet("maxInclusive", v)}
            onClear={() => onClear("maxInclusive")}
          />
        </div>
      )}

      {showDigits && (
        <div className={PAIR_GRID}>
          <NumberOverrideField
            label="Total digits"
            ariaLabel="Total digits"
            baseline={totalDigits.baseline}
            overridden={totalDigits.overridden}
            provenance={chipFor("totalDigits")}
            resetTo={resetTo("totalDigits")}
            warning={totalDigitsWarn}
            effective={totalDigits.effective}
            allowNull
            emptyLabel="none"
            onSet={(v) => onSet("totalDigits", v)}
            onClear={() => onClear("totalDigits")}
          />
          <NumberOverrideField
            label="Fraction digits"
            ariaLabel="Fraction digits"
            baseline={fractionDigits.baseline}
            overridden={fractionDigits.overridden}
            provenance={chipFor("fractionDigits")}
            resetTo={resetTo("fractionDigits")}
            warning={fractionDigitsWarn}
            effective={fractionDigits.effective}
            allowNull
            emptyLabel="none"
            onSet={(v) => onSet("fractionDigits", v)}
            onClear={() => onClear("fractionDigits")}
          />
        </div>
      )}

      {showPattern && (
        <OverrideRow
          label="Pattern"
          overridden={patternOverridden}
          provenance={chipFor("pattern")}
          resetTo={resetTo("pattern")}
          warning={patternWarn}
          onReset={() => onClear("pattern")}
        >
          <InlineEdit
            value={patternEffective}
            onCommit={commitPattern}
            ariaLabel="Pattern"
            placeholder="No pattern"
          />
        </OverrideRow>
      )}

      {showAllowedValues && (
        <OverrideRow
          label="Allowed values"
          overridden={allowedOverridden}
          provenance={chipFor("allowedValues", summarizeList)}
          resetTo={resetTo("allowedValues", summarizeList)}
          warning={allowedWarn}
          onReset={() => onClear("allowedValues")}
        >
          <EditableList
            values={effectiveAllowed}
            onChange={commitAllowed}
            ariaLabel="Allowed values"
            placeholder="Add an allowed value…"
            validate={validateValue}
          />
        </OverrideRow>
      )}

      {showExamples && (
        <OverrideRow
          label="Examples"
          overridden={examplesOverridden}
          provenance={chipFor("examples", summarizeList)}
          resetTo={resetTo("examples", summarizeList)}
          onReset={() => onClear("examples")}
        >
          <EditableList
            values={effectiveExamples}
            onChange={commitExamples}
            ariaLabel="Examples"
            placeholder="Add an example…"
            validate={validateExample}
          />
        </OverrideRow>
      )}

      {propertyNames.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="text-[0.625rem] tracking-wide text-muted-foreground uppercase">
            Annotations
          </div>
          {propertyNames.map((name) => {
            // Annotations have no ISO baseline: a value is set by this MIG (own)
            // or inherited from a parent; show the effective value + provenance.
            const ownVal = customValues[name]
            const projected = node.annotations[name]
            const inheritedBelow = projected
              ? projectedBelow(projected, leafDepth)
              : null
            const inhVal = inheritedBelow?.value ?? undefined
            const overridden = ownVal != null && ownVal !== ""
            const inheritedHere = !overridden && inhVal != null && inhVal !== ""
            const value =
              (overridden ? ownVal : inheritedHere ? inhVal : "") ?? ""
            return (
              <div key={name} className="flex items-start gap-2">
                <div className="flex w-28 shrink-0 items-center gap-1.5 pt-1.5 text-xs font-medium break-words">
                  {name}
                  {projected && (
                    <ProvenanceChip
                      projected={projected}
                      layers={layers}
                      leafDepth={leafDepth}
                      render={(v) => v || "—"}
                      label={name}
                    />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <InlineEdit
                    value={value}
                    onCommit={(v) => setCustomValue(name, v)}
                    ariaLabel={`${name} value`}
                    placeholder="—"
                  />
                </div>
              </div>
            )
          })}
        </div>
      )}

      {constraints}
    </DetailPanel>
  )
}

/** A short, tooltip-friendly summary of a value list. */
function summarize(values: string[]): string {
  if (values.length === 0) return "none"
  const head = values.slice(0, 8).join(", ")
  return values.length > 8 ? `${head}, … (${values.length})` : head
}

/**
 * A numeric override field (occurs, length, …). `allowNull` controls whether an
 * empty input means "no constraint" (`null`) — true for the nullable facets,
 * false for min-occurs which must stay a number. A `null` value reads as
 * `<none>`; `emptyLabel` is the edit placeholder hinting what empty means
 * (e.g. "unbounded", "none").
 */
function NumberOverrideField({
  label,
  ariaLabel,
  baseline,
  overridden,
  provenance = null,
  resetTo,
  warning = null,
  effective,
  allowNull,
  emptyLabel,
  integer = true,
  onSet,
  onClear,
}: {
  label: string
  ariaLabel: string
  baseline: number | null
  overridden: boolean
  /** The field's layer chip + blame popover. */
  provenance?: ReactNode
  /** The baseline a reset restores, rendered for display. */
  resetTo: string
  warning?: string | null
  effective: number | null
  allowNull: boolean
  emptyLabel: string
  /** Require a whole number (occurs/length) vs. allow decimals (inclusive). */
  integer?: boolean
  onSet: (value: number | null) => void
  onClear: () => void
}) {
  // Empty facet reads as "<none>" in view (consistent with text fields);
  // `emptyLabel` is only the editing hint for what leaving it empty means.
  const fmt = (v: number | null) => (v === null ? "<none>" : String(v))

  const commit = (text: string) => {
    const t = text.trim()
    let value: number | null
    if (t === "") {
      if (!allowNull) return // ignore: this facet must remain a number
      value = null
    } else {
      const n = Number(t)
      const valid =
        (integer ? Number.isInteger(n) : Number.isFinite(n)) && n >= 0
      if (!valid) return // ignore invalid input
      value = n
    }
    if (value === baseline) onClear()
    else onSet(value)
  }

  return (
    <OverrideRow
      label={label}
      overridden={overridden}
      provenance={provenance}
      resetTo={resetTo}
      warning={warning}
      onReset={onClear}
    >
      <InlineEdit
        value={effective === null ? "" : String(effective)}
        display={fmt(effective)}
        onCommit={commit}
        ariaLabel={ariaLabel}
        placeholder={emptyLabel}
        type="number"
      />
    </OverrideRow>
  )
}

/**
 * One editable override field: a label, plus the field's provenance chip
 * (★/①… with the blame popover — nothing for an unmarked ISO original) and a
 * reset affordance when **overridden here**.
 */
function OverrideRow({
  label,
  overridden,
  provenance = null,
  resetTo,
  warning = null,
  onReset,
  children,
}: {
  label: string
  overridden: boolean
  /** The field's layer chip + blame popover. */
  provenance?: ReactNode
  /** The baseline a reset restores, rendered for display. */
  resetTo: string
  /** Advisory warning (loosening, empty range, bad pattern) beneath the field. */
  warning?: string | null
  onReset: () => void
  children: ReactNode
}) {
  return (
    <div>
      {/* One height with or without the chip and Reset, so an override
          never moves a field out of line with its neighbour in a pair. */}
      <div className="flex min-h-4 items-center gap-1.5">
        <span className="text-[0.625rem] tracking-wide text-muted-foreground uppercase">
          {label}
        </span>
        {provenance}
        {overridden && <ResetButton resetTo={resetTo} onReset={onReset} />}
      </div>
      {children}
      {warning && (
        <p
          role="alert"
          className="mt-1 flex items-center gap-1 text-xs text-amber-600 dark:text-amber-500"
        >
          <WarningIcon className="size-3 shrink-0" aria-hidden />
          {warning}
        </p>
      )}
    </div>
  )
}
