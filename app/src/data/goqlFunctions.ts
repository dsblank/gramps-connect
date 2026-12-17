/**
 * The functions gramps-web-api supplies to GOQL queries
 * (gramps_webapi/api/resources/query_functions.py), for Tab completion:
 * `handle in ancestors(gramps_id='I0001', generations=3)`,
 * `handle in descendants(gramps_id=['I0001', 'I0002'])`,
 * `handle in spouses_of(gramps_id='I0001')`,
 * `place in enclosed_by(gramps_id='P0042')`. GOQL itself
 * defines none -- each server decides which it offers -- so the browser
 * can't learn them from the exported vocabulary; this list mirrors that
 * file and changes with it. Shaped as GOQL's
 * `vocabulary.function_vocabulary()` gives them. A server without one
 * of these rejects it on Enter with GOQL's usual "isn't a GOQL function".
 */
import type { QueryFunctionVocabulary } from "../store/goqlCompletion";

import { N_ } from "../i18n/i18n";
const WALK_PARAMS: QueryFunctionVocabulary["params"] = [
  // No default (null): every generation, however deep; the server's limit
  // on how many people one query's calls reach ends a walk instead.
  { name: "generations", type: "integer", default: null, min: 1 },
  // the nearest generation to keep; none: from the parents or children
  { name: "min_generations", type: "integer", default: null, min: 1 },
  { name: "blood_only", type: "boolean", default: false },
];

/** How many people one person function's call may start from
 * (the server's MAX_START): `ancestors(gramps_id=['I0001', 'I0002'])`. */
export const MAX_START_PEOPLE = 1000;

export const GOQL_FUNCTIONS: QueryFunctionVocabulary[] = [
  { name: "ancestors", start: "Person", returns: "Person", help: N_("Parents, grandparents and so on"), params: WALK_PARAMS, max_start: MAX_START_PEOPLE },
  {
    name: "descendants", start: "Person", returns: "Person", help: N_("Children, grandchildren and so on"),
    params: [...WALK_PARAMS, { name: "with_spouses", type: "boolean", default: false }], max_start: MAX_START_PEOPLE,
  },
  // "_of": GOQL already has a per-person `siblings` list
  { name: "spouses_of", start: "Person", returns: "Person", help: N_("Spouses and partners"), params: [], max_start: MAX_START_PEOPLE },
  {
    name: "siblings_of", start: "Person", returns: "Person", help: N_("Brothers and sisters"),
    params: [{ name: "half", type: "boolean", default: false }], max_start: MAX_START_PEOPLE,
  },
  // Shares its name with a place's `enclosed_by` link (the place directly
  // above); GOQL 0.5.26 keeps them apart, and so does completion.
  { name: "enclosed_by", start: "Place", returns: "Place", help: N_("Places inside it: towns, villages and so on"), params: [] },
  { name: "encloses", start: "Place", returns: "Place", help: N_("Places around it: county, country and so on"), params: [] },
];
