/**
 * The functions gramps-web-api supplies to GOQL queries
 * (gramps_webapi/api/resources/query_functions.py), for Tab completion:
 * `handle in ancestors(gramps_id='I0001', generations=3)`. GOQL itself
 * defines none -- each server decides which it offers -- so the browser
 * can't learn them from the exported vocabulary; this list mirrors that
 * file and changes with it. Shaped as GOQL's
 * `vocabulary.function_vocabulary()` gives them. A server without one
 * of these rejects it on Enter with GOQL's usual "isn't a GOQL function".
 */
import type { QueryFunctionVocabulary } from "../store/goqlCompletion";

/** query_functions.MAX_GENERATIONS: the most generations, and the default. */
const MAX_GENERATIONS = 50;

const WALK_PARAMS: QueryFunctionVocabulary["params"] = [
  { name: "generations", type: "integer", default: MAX_GENERATIONS, min: 1, max: MAX_GENERATIONS },
  { name: "blood_only", type: "boolean", default: false },
];

export const GOQL_FUNCTIONS: QueryFunctionVocabulary[] = [
  { name: "ancestors", start: "Person", returns: "Person", help: "Parents, grandparents and so on", params: WALK_PARAMS },
  { name: "descendants", start: "Person", returns: "Person", help: "Children, grandchildren and so on", params: WALK_PARAMS },
];
