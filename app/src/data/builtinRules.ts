/**
 * Every built-in rule the Filters dialog offers: gqlFilterPresets.ts's
 * catalog plus the Relationships rules (relationshipRules.ts). Kept apart
 * because gqlFilterPresets.ts must stay import-free (scripts/
 * export-gql-presets.mjs and pyodidePoc/grampletManifest.ts load it on its
 * own), and the Relationships rules are built by code, not plain data.
 * Places that assemble the rule catalog (the Filters dialog, the filter
 * summary, chart filters) start from this list.
 */

import { gqlFilterPresets, type GqlFilterPreset } from "./gqlFilterPresets";
import { relationshipRules } from "./relationshipRules";

export const builtinRules: readonly GqlFilterPreset[] = [...relationshipRules, ...gqlFilterPresets];
