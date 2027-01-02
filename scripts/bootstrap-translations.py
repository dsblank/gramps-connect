#!/usr/bin/env python3
"""Refresh the app's static translations from Weblate (hosted.weblate.org),
where Gramps and Gramps Web are translated. Weblate's read-only API is
public; each component comes as one zip, so a run is two requests (the
anonymous limit is 100 a day).

  - app/public/lang/{locale}.json -- Gramps Web's UI strings (Weblate's "web"
    component, {english: translated} JSON), merged with each addon's own
    strings from ../addons-source/*/po/{locale}-local.po when that checkout
    is there. One file per locale.
  - app/public/lang/names.json -- each language's name in that language,
    for the language picker.
  - app/public/lang/gramps/{locale}.json -- the Gramps desktop words the app
    shows (the list in app/src/i18n/i18n.ts, read through
    `node scripts/i18n-extract.mjs --vocabulary`), from the latest Gramps
    catalog (the "gramps" component's po files). The server translates those
    words itself with whichever Gramps it has installed, and its answer wins;
    these fill in whatever an older Gramps doesn't have yet. A word kept under
    a gettext context is stored under its plain English, like the server's
    answer.

Weblate's locale codes can differ from the ones used here (nb_NO, zh_Hans);
the files in each component are already named with the ones Gramps and
Gramps Web use (nb, zh_CN), and those names are what is used.

Usage:
    python3 scripts/bootstrap-translations.py [--lang xx [xx ...]] [--force]
                                              [--cache DIR]

--cache DIR keeps the two downloads (web.zip, gramps.zip) in DIR and reuses
them when they are already there, to run again without asking Weblate.
Requires polib (`pip install polib`) and node.
"""

import argparse
import io
import json
import subprocess
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

import polib

REPO_ROOT = Path(__file__).resolve().parent.parent
ADDONS_SOURCE_DIR = REPO_ROOT.parent / "addons-source"
OUT_DIR = REPO_ROOT / "app" / "public" / "lang"
GRAMPS_OUT_DIR = OUT_DIR / "gramps"

# What gettext puts between a context and its text (app/src/i18n/marker.ts).
CONTEXT_SEPARATOR = "\x04"

# Type names Gramps stores under one spelling and translates under another (the
# third and second columns of the type's _DATAMAP): what its catalog has for
# each. Used when the stored spelling has no translation of its own.
CATALOG_SPELLINGS = {
    "Father Age": "Father's Age",
    "Mother Age": "Mother's Age",
    "Bas Mitzvah": "Bat Mitzvah",
}

WEBLATE = "https://hosted.weblate.org/api/components/gramps-project"
# Tells Weblate who is asking, without saying anything about the person.
USER_AGENT = "gramps-connect-translation-refresh"


def download(component: str, cache: Path | None) -> zipfile.ZipFile:
    """Every translation of a Weblate component, as one zip (kept in `cache`
    when given, and reused from there if it is already present)."""
    kept = cache / f"{component}.zip" if cache else None
    if kept and kept.exists():
        print(f"  {component}: using {kept}")
        return zipfile.ZipFile(kept)
    url = f"{WEBLATE}/{component}/file/?format=zip"
    print(f"  {component}: downloading {url}")
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=300) as response:
        data = response.read()
    if kept:
        kept.parent.mkdir(parents=True, exist_ok=True)
        kept.write_bytes(data)
    return zipfile.ZipFile(io.BytesIO(data))


def members(archive: zipfile.ZipFile, folder: str, suffix: str) -> dict[str, str]:
    """{locale: member name} for each file in the zip's `folder`."""
    found = {}
    for name in archive.namelist():
        parent, _, leaf = name.rpartition("/")
        if parent.endswith(folder) and leaf.endswith(suffix):
            found[leaf[: -len(suffix)]] = name
    return found


def web_strings(archive: zipfile.ZipFile, member: str) -> dict[str, str]:
    """{english: translated} JSON, minus untranslated entries: Weblate exports
    those as "", and an empty string would render as blank text rather than
    falling back to English."""
    strings = json.loads(archive.read(member).decode("utf-8"))
    return {english: translated for english, translated in strings.items() if translated}


def fetch_addons_strings(locale: str) -> dict[str, str]:
    """One {locale}-local.po per addon -- flatten and merge all of them,
    dropping context-disambiguated (msgctxt), plural (msgid_plural), obsolete
    and untranslated entries. Those are a small minority and are either
    ambiguous to match by source text alone or need per-language plural-rule
    handling this simple bootstrap doesn't do."""
    result: dict[str, str] = {}
    if not ADDONS_SOURCE_DIR.is_dir():
        return result
    for po_path in sorted(ADDONS_SOURCE_DIR.glob(f"*/po/{locale}-local.po")):
        po = polib.pofile(po_path.read_text(encoding="utf-8"))
        for entry in po:
            if entry.msgctxt or entry.msgid_plural or entry.obsolete:
                continue
            if not entry.translated():
                continue
            result[entry.msgid] = entry.msgstr
    return result


def write_json(path: Path, strings: dict[str, str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(strings, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def app_vocabulary() -> tuple[list[str], dict[str, str]]:
    """The Gramps words the app shows, and the gettext context some are kept under."""
    out = subprocess.run(
        ["node", str(REPO_ROOT / "scripts" / "i18n-extract.mjs"), "--vocabulary"],
        check=True, capture_output=True, text=True, cwd=REPO_ROOT,
    ).stdout
    vocabulary = json.loads(out)
    return vocabulary["words"], vocabulary["contexts"]


def gramps_words(archive: zipfile.ZipFile, member: str, words: list[str], contexts: dict[str, str]) -> dict[str, str]:
    """Gramps' translation of each word, keyed by the English text. Fuzzy and
    plural entries are left out, as gettext's plain lookup does (obsolete ones
    only for a word with no live entry). A word the
    translation leaves as it is adds nothing, so it is left out too."""
    po = polib.pofile(archive.read(member).decode("utf-8"))
    usable = [entry for entry in po if entry.msgstr and not entry.msgid_plural and "fuzzy" not in entry.flags]
    table = {(entry.msgctxt or "", entry.msgid): entry.msgstr for entry in usable if not entry.obsolete}
    # A text Gramps has dropped from its code (an event or attribute type it
    # no longer defines) keeps its translation as an obsolete entry in
    # Weblate. The app still shows such names, since they are in its data, so
    # use that wording for a word with no live entry.
    dropped = {(entry.msgctxt or "", entry.msgid): entry.msgstr for entry in usable if entry.obsolete}
    found = {}
    for word in words:
        # "context<EOT>text": the app asks for it under Gramps' own context
        # and keeps the key as it is; a plain word listed in `contexts` is
        # looked up under its context but kept under its plain English.
        context, separator, english = word.partition(CONTEXT_SEPARATOR)
        key = (context, english) if separator else (contexts.get(word, ""), word)
        english = english if separator else word
        translated = table.get(key) or dropped.get(key) or table.get(("", CATALOG_SPELLINGS.get(word, "")))
        if translated and translated != english:
            found[word] = translated
    return found


def language_names(archive: zipfile.ZipFile, po_files: dict[str, str]) -> dict[str, str]:
    """Each language's name in that language ("de": "Deutsch"): Gramps' own
    translation of the language's English name, in that language's catalog.
    The language picker used to take these from the server, whose installed
    Gramps may lack the catalog, which left "German" in its place. The English
    names are Gramps' own (`_LOCALE_NAMES`, the table the server's list is built from)."""
    try:
        from gramps.gen.utils.grampslocale import _LOCALE_NAMES
    except Exception as err:  # gramps isn't installed here
        print(f"  language names skipped: gramps isn't importable ({err})")
        return {}
    names = {}
    for code, member in po_files.items():
        known = _LOCALE_NAMES.get(code) or _LOCALE_NAMES.get(code[:2])
        if not known or len(known) < 3:
            continue
        english = known[2]
        for entry in polib.pofile(archive.read(member).decode("utf-8")):
            if entry.msgid == english and not entry.msgctxt and not entry.obsolete and entry.msgstr:
                names[code] = entry.msgstr
                break
    return names


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--lang", nargs="+", metavar="XX", help="Only refresh these locale(s)")
    parser.add_argument("--force", action="store_true", help="Overwrite existing lang/*.json files")
    parser.add_argument("--cache", type=Path, metavar="DIR", help="Keep the downloads in DIR and reuse them")
    args = parser.parse_args()

    web = download("web", args.cache)
    gramps = download("gramps", args.cache)
    web_files = {locale: name for locale, name in members(web, "/lang", ".json").items() if locale != "en"}
    po_files = members(gramps, "/po", ".po")

    locales = args.lang if args.lang else sorted(web_files)
    unknown = set(locales) - set(web_files)
    if unknown:
        print(f"Unknown locale(s) (Weblate's Gramps Web has no {', '.join(sorted(unknown))})", file=sys.stderr)
        sys.exit(1)

    print(f"Refreshing {len(locales)} locale(s) into {OUT_DIR}/")
    for locale in locales:
        out_path = OUT_DIR / f"{locale}.json"
        if out_path.exists() and not args.force:
            print(f"  skipping {locale} (already exists, use --force to refresh)")
            continue
        addons = fetch_addons_strings(locale)
        strings = web_strings(web, web_files[locale])
        if not addons and not strings:
            print(f"  {locale}: nothing found, skipping")
            continue
        merged = {**addons, **strings}  # web wins on collision
        write_json(out_path, merged)
        print(f"  {locale}: {len(merged)} strings -> {out_path.relative_to(REPO_ROOT)}")

    words, contexts = app_vocabulary()
    print(f"Gramps' words ({len(words)}) from Weblate's latest catalog into {GRAMPS_OUT_DIR}/")
    for locale in (args.lang if args.lang else sorted(po_files)):
        if locale not in po_files:
            continue
        found = gramps_words(gramps, po_files[locale], words, contexts)
        path = GRAMPS_OUT_DIR / f"{locale}.json"
        if found:
            write_json(path, found)
            print(f"  {locale}: {len(found)} words")
        elif path.exists():
            path.unlink()

    if not args.lang:
        names = language_names(gramps, po_files)
        if names:
            write_json(OUT_DIR / "names.json", names)
            print(f"  wrote {len(names)} language names -> app/public/lang/names.json")

    # What the app actually has static data for, regardless of which subset
    # --lang targeted this run -- app/src/components/UserMenu.tsx's language
    # picker fetches this (a plain static file, no auth needed) and
    # intersects it with gramps-web-api's live /api/translations/ list, so
    # it only ever offers a language this app can genuinely show something
    # translated in.
    available = sorted(p.stem for p in OUT_DIR.glob("*.json") if p.stem not in ("index", "names"))
    index_path = OUT_DIR / "index.json"
    index_path.write_text(json.dumps(available, indent=2) + "\n", encoding="utf-8")
    print(f"  wrote {index_path.relative_to(REPO_ROOT)} ({len(available)} locales)")


if __name__ == "__main__":
    main()
