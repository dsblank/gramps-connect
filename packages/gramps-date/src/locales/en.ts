// English -- the one language built in rather than loaded on demand (the
// default, and the fallback for any language not loaded). Strings:
// ./en.generated.ts (Gramps' base DateDisplay/DateParser in an en_US
// locale -- month-first numeric dates). Layouts: Gramps' base ones.

import { strings } from "./en.generated.js";
import { TYPED_FORMS } from "./typedForms.js";
import { fromGramps } from "./fromGramps.js";

export const en = fromGramps(strings, { typedForms: TYPED_FORMS.en });
