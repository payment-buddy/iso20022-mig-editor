import { type ReactNode } from "react"
import {
  ArrowCounterClockwiseIcon,
  PlusIcon,
  WarningIcon,
} from "@phosphor-icons/react"
import type { ElementOverride } from "@/core/types/types"
import {
  createValueValidator,
  looseningWarning,
  patternWarning,
  rangeWarning,
} from "@/core/mig/fieldValidation"
import {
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
import { DetailPanel, Field } from "@/features/repository/ElementTree"
import { ProvenanceDot } from "./ProvenanceDot"

/** `name version` for a provenance tooltip; undefined when ISO. */
const layerName = (layer: Layer | null) =>
  layer ? `${layer.name} ${layer.version}` : undefined

/**
 * Element detail/edit panel for the MIG Editor. Read-only
 * identity fields plus editable override fields, each showing its inherited
 * baseline (with the contributing MIG named, via the projection's blame stack)
 * and an overridden flag + reset-to-inherited affordance.
 */
export function MigElementDetail({
  node,
  leafDepth,
  propertyNames,
  onSet,
  onClear,
  onAddConstraint,
}: {
  /** The projected element — ISO base plus every layer's touches. */
  node: MigNode
  /** The edited MIG's chain depth; its touches read as "overridden here". */
  leafDepth: number
  /** Declared MIG-level annotation names (managed in the metadata block). */
  propertyNames: string[]
  /** Persist one override field. */
  onSet: <K extends keyof ElementOverride>(
    field: K,
    value: ElementOverride[K]
  ) => void
  /** Drop one override field (back to inherited). */
  onClear: (field: keyof ElementOverride) => void
  /** Add a MIG-specific constraint to this element and select it in the tree. */
  onAddConstraint: () => void
}) {
  const { element, path } = node
  // Key-presence, not truthiness: a stored `null` still counts as set — a
  // leaf-depth touch in the projected stack is exactly that.
  const has = (field: FieldKey) => {
    const p = node.fields[field]
    return p !== undefined && touchedAt(p, leafDepth)
  }
  const below = (field: FieldKey) => {
    const p = node.fields[field]
    return p
      ? projectedBelow(p, leafDepth)
      : { value: null, state: "iso" as const, source: null }
  }
  // A field shown without its own override but set by a parent reads "inherited".
  const inheritedHere = (field: FieldKey) =>
    !has(field) && below(field).state !== "iso"
  /** The layer that set the baseline (reset target), for the dot tooltip. */
  const sourceName = (field: FieldKey) => layerName(below(field).source)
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
  // Per-field state for a numeric facet: baseline (inherited-or-ISO), own-
  // override and inherited flags, and the effective value in force.
  const numField = (field: NumericFieldKey) => {
    const baseline = baselineOf(field) as number | null
    const overridden = has(field)
    const raw = node.fields[field]?.effective
    return {
      baseline,
      overridden,
      inherited: inheritedHere(field),
      sourceName: sourceName(field),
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

  // Loosening / range warnings (advisory).
  const minOccursWarn = looseningWarning(
    "min occurs",
    minOccurs.baseline,
    minOccurs.effective,
    "min"
  )
  // Any max occurs below min occurs is flagged — including `maxOccurs: 0`
  // (exclusion) while min still requires the element. Set min occurs to 0 too for
  // a clean exclusion.
  const maxOccursWarn =
    maxOccurs.effective !== null &&
    minOccurs.effective !== null &&
    maxOccurs.effective < minOccurs.effective
      ? `Occurs: max ${maxOccurs.effective} is below min ${minOccurs.effective}.`
      : looseningWarning(
          "max occurs",
          maxOccurs.baseline,
          maxOccurs.effective,
          "max"
        )
  const minLengthWarn = looseningWarning(
    "min length",
    minLength.baseline,
    minLength.effective,
    "min"
  )
  const maxLengthWarn =
    rangeWarning("Length", minLength.effective, maxLength.effective) ??
    looseningWarning(
      "max length",
      maxLength.baseline,
      maxLength.effective,
      "max"
    )
  const minInclusiveWarn = looseningWarning(
    "min inclusive",
    minInclusive.baseline,
    minInclusive.effective,
    "min"
  )
  const maxInclusiveWarn =
    rangeWarning("Inclusive", minInclusive.effective, maxInclusive.effective) ??
    looseningWarning(
      "max inclusive",
      maxInclusive.baseline,
      maxInclusive.effective,
      "max"
    )
  const totalDigitsWarn = looseningWarning(
    "total digits",
    totalDigits.baseline,
    totalDigits.effective,
    "max"
  )
  const fractionDigitsWarn = looseningWarning(
    "fraction digits",
    fractionDigits.baseline,
    fractionDigits.effective,
    "max"
  )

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
  const patternWarn = patternWarning(patternEffective || null)
  const commitPattern = (text: string) => {
    const value = text === "" ? null : text
    if (value === basePattern) onClear("pattern")
    else onSet("pattern", value)
  }

  // A stored explicit `null` list ("remove the restriction", MIG_FORMAT §5) —
  // shown as an empty list; an empty-list commit must PRESERVE it rather than
  // clear back to inheriting. "Reset to inherited" is the way out of it.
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

  // Allowed values and examples are validated against the effective (inherited +
  // own) length/pattern, so an inherited constraint still applies. Rebuild the
  // merged override for this path from the projection's effective values.
  const effectiveOverride: ElementOverride = {}
  for (const [field, p] of Object.entries(node.fields)) {
    if (p.state !== "iso")
      (effectiveOverride as Record<string, FieldValue>)[field] = p.effective
  }
  const validateValue = createValueValidator(element, effectiveOverride)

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
        inherited={inheritedHere("definition")}
        baseline={defBaseline || "none"}
        sourceName={sourceName("definition")}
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

      <div className="grid grid-cols-2 gap-3">
        <NumberOverrideField
          label="Min occurs"
          ariaLabel="Min occurs"
          baseline={minOccurs.baseline}
          overridden={minOccurs.overridden}
          inherited={minOccurs.inherited}
          sourceName={minOccurs.sourceName}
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
          inherited={maxOccurs.inherited}
          sourceName={maxOccurs.sourceName}
          warning={maxOccursWarn}
          effective={maxOccurs.effective}
          allowNull
          emptyLabel="unbounded"
          onSet={(v) => onSet("maxOccurs", v)}
          onClear={() => onClear("maxOccurs")}
        />
      </div>

      {showLength && (
        <div className="grid grid-cols-2 gap-3">
          <NumberOverrideField
            label="Min length"
            ariaLabel="Min length"
            baseline={minLength.baseline}
            overridden={minLength.overridden}
            inherited={minLength.inherited}
            sourceName={minLength.sourceName}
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
            inherited={maxLength.inherited}
            sourceName={maxLength.sourceName}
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
        <div className="grid grid-cols-2 gap-3">
          <NumberOverrideField
            label="Min inclusive"
            ariaLabel="Min inclusive"
            baseline={minInclusive.baseline}
            overridden={minInclusive.overridden}
            inherited={minInclusive.inherited}
            sourceName={minInclusive.sourceName}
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
            inherited={maxInclusive.inherited}
            sourceName={maxInclusive.sourceName}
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
        <div className="grid grid-cols-2 gap-3">
          <NumberOverrideField
            label="Total digits"
            ariaLabel="Total digits"
            baseline={totalDigits.baseline}
            overridden={totalDigits.overridden}
            inherited={totalDigits.inherited}
            sourceName={totalDigits.sourceName}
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
            inherited={fractionDigits.inherited}
            sourceName={fractionDigits.sourceName}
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
          inherited={inheritedHere("pattern")}
          warning={patternWarn}
          baseline={basePattern || "none"}
          sourceName={sourceName("pattern")}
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
          inherited={inheritedHere("allowedValues")}
          baseline={summarize(baseAllowedValues)}
          sourceName={sourceName("allowedValues")}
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
          inherited={inheritedHere("examples")}
          baseline={summarize(baseExamples)}
          sourceName={sourceName("examples")}
          onReset={() => onClear("examples")}
        >
          <EditableList
            values={effectiveExamples}
            onChange={commitExamples}
            ariaLabel="Examples"
            placeholder="Add an example…"
            validate={validateValue}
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
                  <ProvenanceDot
                    overridden={overridden}
                    inherited={inheritedHere}
                    baseline={inhVal || "—"}
                    sourceName={layerName(inheritedBelow?.source ?? null)}
                  />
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

      <div className="border-t border-border pt-3">
        <button
          type="button"
          onClick={onAddConstraint}
          className="flex items-center gap-1 rounded-sm text-xs font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/30"
        >
          <PlusIcon className="size-3.5" aria-hidden />
          Add constraint
        </button>
      </div>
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
  inherited = false,
  warning = null,
  sourceName,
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
  inherited?: boolean
  warning?: string | null
  /** The MIG that set the baseline, for the provenance tooltip. */
  sourceName?: string
  effective: number | null
  allowNull: boolean
  emptyLabel: string
  /** Require a whole number (occurs/length) vs. allow decimals (inclusive). */
  integer?: boolean
  onSet: (value: number | null) => void
  onClear: () => void
}) {
  // Empty facet reads as "<none>" in view/tooltip (consistent with text fields);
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
      inherited={inherited}
      warning={warning}
      baseline={fmt(baseline)}
      sourceName={sourceName}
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
 * One editable override field: a label, plus a state affordance — a green dot +
 * reset when **overridden here**, or a blue dot when the value comes from a
 * parent MIG (otherwise it's the unmarked ISO original). The dot colours match
 * the element-tree tints. Both carry the baseline in their tooltip.
 */
function OverrideRow({
  label,
  overridden,
  inherited = false,
  warning = null,
  baseline,
  sourceName,
  onReset,
  children,
}: {
  label: string
  overridden: boolean
  inherited?: boolean
  /** Advisory loosening warning shown beneath the field. */
  warning?: string | null
  baseline: string
  /** The MIG that set the baseline, for the provenance tooltip. */
  sourceName?: string
  onReset: () => void
  children: ReactNode
}) {
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="text-[0.625rem] tracking-wide text-muted-foreground uppercase">
            {label}
          </span>
          <ProvenanceDot
            overridden={overridden}
            inherited={inherited}
            baseline={baseline}
            sourceName={sourceName}
          />
        </div>
        {overridden && (
          <button
            type="button"
            onClick={onReset}
            className="flex items-center gap-1 rounded-sm text-[0.625rem] text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/30"
          >
            <ArrowCounterClockwiseIcon className="size-3" aria-hidden />
            Reset to inherited
          </button>
        )}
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
