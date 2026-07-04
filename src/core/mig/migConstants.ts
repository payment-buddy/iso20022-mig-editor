// Canonical serialization order for MIG YAML export. The element-override
// field order is derived from the field registry (`core/model/fields.ts`) —
// the single source of truth — with the composite maps appended; the other
// orders cover keys that have no registry (MIG metadata, constraint entries).

import { FIELD_KEYS } from "@/core/model/fields"
import type {
  AdditionalConstraint,
  ConstraintOverride,
  ElementOverride,
  MessageImplementationGuide,
} from "@/core/types/types"

export const MIG_PROPERTY_ORDER: readonly (keyof MessageImplementationGuide)[] =
  [
    "name",
    "version",
    "messageIdentifier",
    "parentMIG",
    "description",
    "elementAnnotationNames",
    "constraintAnnotationNames",
    "elementOverrides",
  ]

export const ELEMENT_OVERRIDE_PROPERTY_ORDER: readonly (keyof ElementOverride)[] =
  [...FIELD_KEYS, "annotations", "additionalConstraints", "constraintOverrides"]

// Field order within each `additionalConstraints` entry (the name is the map key).
export const ADDITIONAL_CONSTRAINT_PROPERTY_ORDER: readonly (keyof AdditionalConstraint)[] =
  ["definition", "expression", "enabled", "annotations"]

export const CONSTRAINT_OVERRIDE_PROPERTY_ORDER: readonly (keyof ConstraintOverride)[] =
  ["definition", "expression", "disabled", "annotations"]
