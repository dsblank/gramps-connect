#!/usr/bin/env python3
"""Write app/src/data/csvWords.json: the words desktop Gramps puts in a CSV
export, in every language it is translated into.

Desktop's "Translate headers" option writes the header row in the user's
language, and genders and place types are always written that way. The CSV
importer only knows English and the server's own language, so
app/src/store/csvImport.ts turns these words back into ones it knows.

Usage: python3 scripts/export-csv-words.py <gramps-checkout>

Requires: polib (`pip install polib`).
"""

import json
import sys
from pathlib import Path

import polib

# The four tables gramps/plugins/export/exportcsv.py writes, in its order.
# (context, word) where the exporter gives a context.
TABLES = {
    "place": ["Place", "Title", "Name", "Type", "Latitude", "Longitude", "Code", "Enclosed_by", "Date"],
    "person": [
        "Person", "Surname", "Given", "Call", "Nickname", "Suffix", "Prefix", ("Person", "Title"), "Gender",
        "Birth date", "Birth place", "Birth source", "Baptism date", "Baptism place", "Baptism source",
        "Death date", "Death place", "Death source", "Burial date", "Burial place", "Burial source", "Note",
    ],
    "marriage": ["Marriage", "Husband", "Wife", "Date", "Place", "Source", "Note"],
    "family": ["Family", "Child"],
}
GENDERS = ["male", "female", ("gender", "unknown"), ("gender", "other")]
# gramps.gen.lib.placetype.PlaceType._DATAMAP, without Custom.
PLACE_TYPES = [
    "Unknown", "Country", "State", "County", "City", "Parish", "Locality", "Street", "Province", "Region",
    "Department", "Neighborhood", "District", "Borough", "Municipality", "Town", "Village", "Hamlet", "Farm",
    "Building", "Number",
]


def main() -> None:
    po_dir = Path(sys.argv[1]) / "po"
    groups = {**TABLES, "gender": GENDERS, "placeType": PLACE_TYPES}

    def word(key):
        return key if isinstance(key, str) else key[1]

    out = {"en": {name: [word(k) for k in keys] for name, keys in groups.items()}}
    for path in sorted(po_dir.glob("*.po")):
        if path.stem.startswith("en"):
            continue
        found = {(e.msgctxt, e.msgid): e.msgstr for e in polib.pofile(str(path)) if e.translated()}

        def translate(key):
            if isinstance(key, str):
                return found.get((None, key)) or key
            # sgettext() falls back to the word without its context.
            return found.get(key) or found.get((None, key[1])) or key[1]

        entry = {name: [translate(k) for k in keys] for name, keys in groups.items()}
        if entry != out["en"]:
            out[path.stem] = entry

    target = Path(__file__).resolve().parent.parent / "app/src/data/csvWords.json"
    target.parent.mkdir(exist_ok=True)
    rows = ",\n".join(f"{json.dumps(k)}: {json.dumps(v, ensure_ascii=False)}" for k, v in out.items())
    target.write_text("{\n" + rows + "\n}\n", encoding="utf-8")
    print(f"{target}: {len(out)} languages")


if __name__ == "__main__":
    main()
