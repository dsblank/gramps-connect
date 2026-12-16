// The InfoButton next to GrampletEditDialog.tsx's "Code" label opens this:
// what's defined in a Gramplet's Python namespace before its code runs
// (see pyodideWorker.ts's BOOTSTRAP_PY and types.ts's own top-comment,
// which this is a friendlier, example-driven version of for someone
// writing a Gramplet rather than reading the worker's source). Internal-
// only names (bare `filter`/`get_object`/`get_raw_object`, superseded by
// `db`'s own methods and the `people`/`families`/etc. convenience
// functions) are deliberately not documented here -- a Gramplet author
// has no reason to reach for them directly any more.
import { Code, Modal, ScrollArea, Stack, Table, Text } from "@mantine/core";
import { t } from "../i18n/i18n";
import { GoqlSyntaxReference, Section, SymbolRow } from "../components/GoqlSyntaxReference";

export function GrampletHelpDialog({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  return (
    // zIndex set explicitly -- opened from inside GrampletEditDialog.tsx's
    // own Modal, and an ordinary nested Modal defaults to the *same* base
    // z-index as its parent, rendering underneath it (see
    // MapItemEditorDialog.tsx's own info-Modal / RefPickerField.tsx for
    // this exact Mantine footgun).
    <Modal
      opened={opened}
      onClose={onClose}
      title={t("Writing a Gramplet")}
      size="lg"
      zIndex={1000}
      scrollAreaComponent={ScrollArea.Autosize}
    >
      <Stack gap="lg">
        <Text size="sm">
          {t(
            "A Gramplet's Python code runs in a sandbox with no access to the page or the network of its own -- only the functions below, which reach the tree through Gramps Connect's own API."
          )}
        </Text>

        <Section title={t("Reading data")}>
          <Text size="sm">
            {t(
              "object_type is always one of: person, family, event, place, repository, source, citation, media, note, tag."
            )}
          </Text>
          <Table verticalSpacing={6} withRowBorders={false}>
            <Table.Tbody>
              <SymbolRow
                symbol="people(where=None, what=None, order=None, limit=50)"
                meaning={t(
                  "Every person matching where (a query -- see below), as full records, in one call. Same for families(), events(), places(), repositories(), sources(), citations(), media(), notes(), tags(). limit=None means every match -- one request per 1000, but every field of every record, so on a big tree that's a lot to download: pass what= (a list of field names, as for filter()) if you only need a few."
                )}
              />
              <SymbolRow
                symbol="db.get_person_from_handle(handle)"
                meaning={t(
                  "One specific record by handle, as a real Gramps object (every method Gramps desktop's own addons use, e.g. .get_primary_name()). Same for the other 9 types, e.g. db.get_family_from_handle(handle)."
                )}
              />
              <SymbolRow
                symbol="db.get_raw_person_data(handle)"
                meaning={t(
                  "The same one record, but as plain data (see 'Dot access' below) instead of a real object -- lighter, and what people()/families()/etc. use internally. Same for the other 9 types, e.g. db.get_raw_family_data(handle)."
                )}
              />
              <SymbolRow
                symbol="db.get_person_backlinks(handle)"
                meaning={t(
                  "Every other record that refers to this one, grouped by object type, e.g. {'family': [...], 'citation': [...]} -- values are handles, not resolved objects. A single real network round trip, backed by the tree's own reverse-reference index server-side, not a scan over every object of every type. Same for the other 9 types, e.g. db.get_family_backlinks(handle)."
                )}
              />
              <SymbolRow
                symbol="db.get_relationship(person1, person2)"
                meaning={t(
                  "How person2 is related to person1, as the same human-readable string Gramps desktop's status bar shows (\"great grandson\", \"first cousin twice removed\") -- None if they aren't related. Computed server-side by the real Gramps relationship calculator. Not cheap (it walks both people's ancestors), so use it for the one or two pairs you display, never in a loop."
                )}
              />
              <SymbolRow
                symbol="db.get_relationships(person1, person2)"
                meaning={t(
                  "Every distinct way the two are related, not just the most direct one -- a list of {'relationship_string': ..., 'common_ancestors': [handle, ...]}, empty when they aren't related. For cousins who married, descent down two lines, and the like; on ordinary data it's the single answer db.get_relationship() already gives."
                )}
              />
              <SymbolRow
                symbol="db.get_relationship_paths(person1, person2, depth=15, max_paths=None, blood_only=False)"
                meaning={t(
                  "The people connecting the two, shortest path first, found on the server through parents, children, siblings and marriages -- quick even on a large tree. Each path is {'steps': [...]} from person1 to person2; each step has 'handle', 'link' (how they're linked to the one before: 'parent', 'child', 'sibling' or 'spouse'), 'relationship_string' (Gramps' words for their relationship to person1) and 'label' (the text to show -- for someone Gramps has no word for, built from the person before, like 'brother-in-law's wife'). A sibling step also has 'parents', and the top of a path has 'partner', the ancestor's spouse. depth is the most links in a path (at most 15); blood_only=True keeps only paths through a common ancestor."
                )}
              />
            </Table.Tbody>
          </Table>
          <Text size="sm" c="dimmed">
            {t(
              "None of these need await written in front of them -- it's inserted automatically, even though they're all real network calls under the hood."
            )}
          </Text>
        </Section>

        <Section title={t("Dot access")}>
          <Text size="sm">
            {t("Every record returned above supports . as well as [\"...\"]:")}
          </Text>
          <Code block>
            {"person.primary_name.first_name\n# same as:\nperson[\"primary_name\"][\"first_name\"]"}
          </Code>
        </Section>

        <Section title={t("The selected record and the Home person")}>
          <Table verticalSpacing={6} withRowBorders={false}>
            <Table.Tbody>
              <SymbolRow
                symbol="get_selected()"
                meaning={t(
                  "Whichever record is currently open on the list's own detail pane, fetched as a real Gramps object -- None if nothing is selected."
                )}
              />
              <SymbolRow
                symbol="get_selection(limit=None)"
                meaning={t(
                  "Every record selected on the list (Ctrl/Shift+click, or Ctrl+A), as real Gramps objects, in the order they were selected -- always including get_selected()'s record, and [] if nothing is selected. A selection can be thousands of records: give limit to fetch only the first that many, and count(type, where=\"handle in Env.SELECTION\") for how many there are in all."
                )}
              />
              <SymbolRow
                symbol="get_home_person()"
                meaning={t(
                  "The Person set as the Home person on the Home page, as a real Gramps object -- None if this browser has never set one."
                )}
              />
            </Table.Tbody>
          </Table>
          <Text size="sm" c="dimmed">
            {t(
              "In a View Gramplet, turn on \"Re-run automatically when the selected record changes\" (next to View, above the code box) to have it re-run itself the moment a different row is selected, or another row is added to the selection -- off by default, since most Gramplets are tree-wide summaries that don't care."
            )}
          </Text>
          <Code block>
            {'person = get_selected()\n'
              + 'if person is not None:\n'
              + '    set_column_titles("Selected")\n'
              + '    row(person)  # renders as a clickable link, not str(person)\n'
              + "else:\n"
              + '    print("Nothing selected.")'}
          </Code>
          <Text size="sm" c="dimmed">
            {t(
              "A View Gramplet attached to \"All\" views (rather than one specific type) can be handed any kind of record -- import the class you're checking for (from gramps.gen.lib import Person, Family) and use isinstance(get_selected(), Person) to tell them apart; type(get_selected()).__name__ (e.g. \"Person\") is there too, if all you need is a label to display rather than a branch."
            )}
          </Text>
          <Text size="sm" c="dimmed">
            {t(
              "The two together are what Gramps desktop's status bar shows -- the selected person's relationship to your Home person:"
            )}
          </Text>
          <Code block>
            {'print(db.get_relationship(get_home_person(), get_selected()) or "Not related")'}
          </Code>
        </Section>

        <Section title={t("Gramplets that open in a window")}>
          <Text size="sm">
            {t(
              "A Gramplet whose Kind is \"Gramplet\" (rather than \"View Gramplet\") runs from the Gramplets menu, in its own window, as soon as it's opened -- so it can take longer and keep running while you work elsewhere. get_selected() and get_filter() read whichever list is open behind the window when it starts -- use get_filter(\"person\") (or another type) to get the filter only when that list is of that type. To ask for input first, draw it with the st widgets (see \"Interactive widgets\" below) and do the real work behind an st.button:"
            )}
          </Text>
          <Code block>
            {'surname = st.text_input("Surname", "Smith")\n'
              + 'if st.button("Run"):\n'
              + '    everyone = people(f"primary_name.surname_list[0].surname == \'{surname}\'", limit=None)\n'
              + '    bar = st.progress(0, text="Checking people...")\n'
              + "    for i, person in enumerate(everyone):\n"
              + "        bar.progress((i + 1) / len(everyone))\n"
              + "        ...\n"
              + "    bar.empty()"}
          </Code>
        </Section>

        <Section title={t("Building a result")}>
          <Table verticalSpacing={6} withRowBorders={false}>
            <Table.Tbody>
              <SymbolRow
                symbol="set_column_titles(*names)"
                meaning={t(
                  "Names the table's columns. Optional -- left out, a column is named after what it holds (Person, Date, ...) when every row agrees, otherwise just numbered."
                )}
              />
              <SymbolRow
                symbol="row(*values)"
                meaning={t(
                  "Adds one row. Dates format automatically; a person/event/etc. becomes a clickable link to that record; anything else is shown as text."
                )}
              />
              <SymbolRow
                symbol="name_of(person)"
                meaning={t(
                  "A person's name as text -- given name, then surnames (\"Root Ancestor\"), as row() labels them. Also takes one of their names, e.g. name_of(person.alternate_names[0])."
                )}
              />
              <SymbolRow
                symbol="html(markup)"
                meaning={t(
                  "Shows raw HTML/SVG instead of a table -- a hand-built SVG string, or a chart library's own render() output. Reaches the page exactly as given, scripts and event handlers included (e.g. pygal's own hover tooltips) -- Gramplet code runs with the same trust as your own account."
                )}
              />
              <SymbolRow
                symbol="relationship_chart(paths, start_label=None)"
                meaning={t(
                  "Draws a path from db.get_relationship_paths(), or a list of them with a pager, the way a family tree shows it: a line of parents or children one column, one row per generation, the common ancestor above the two sides, marriages across with rings, and the parents above a sibling link. Names and dates come from the app; each card shows that step's 'label', so change those first to relabel anyone. start_label names the first person (\"Home person\" if left out)."
                )}
              />
              <SymbolRow
                symbol="bibliography(cited, title=None)"
                meaning={t(
                  "Lists citations as a numbered bibliography: each source once, with its citations lettered below, every one written as its own Formatted citation shows it (manual text, or the format chosen for it, its source or the tree), sorted by repository, source, date and page. cited is a citation or a list of them: Citation objects, records from citations(), or handles. Has its own Copy button."
                )}
              />
            </Table.Tbody>
          </Table>
          <Text size="sm" c="dimmed">
            {t(
              "row(), html(), and print() all add to the result instead of replacing it -- call any of them as many times as you like, in any order, and each shows up in the order it was called, even a traceback if the code crashed partway through."
            )}
          </Text>
        </Section>

        <Section title={t("Example")}>
          <Code block>
            {'for person in people("gender == 1", limit=10):\n'
              + '    row(person, person.gramps_id)'}
          </Code>
        </Section>

        <Section title={t("Interactive widgets")}>
          <Text size="sm">
            {t(
              "Streamlit's own names, so Streamlit's docs work as a reference too. Clicking one reruns just this Gramplet's own code -- not the whole page -- and each widget's current value is remembered under its key (the label, unless you pass key= yourself) across those reruns, in st.session_state."
            )}
          </Text>
          <Table verticalSpacing={6} withRowBorders={false}>
            <Table.Tbody>
              <SymbolRow
                symbol="st.button(label, key=None)"
                meaning={t("True on the one rerun triggered by clicking it, False every other time.")}
              />
              <SymbolRow
                symbol={'st.text_input(label, value="", key=None)'}
                meaning={t("A text box; returns its current value.")}
              />
              <SymbolRow
                symbol="st.checkbox(label, value=False, key=None)"
                meaning={t("A checkbox; returns its current checked state.")}
              />
              <SymbolRow
                symbol="st.selectbox(label, options, index=0, key=None)"
                meaning={t("A dropdown; returns the currently selected option.")}
              />
              <SymbolRow
                symbol={'st.number_input(label, min_value=None, max_value=None, value="min", step=None, format=None, key=None)'}
                meaning={t(
                  "A number box; returns its current value -- an int if every number you give is an int, a float otherwise. format is printf-style, e.g. \"%.2f\"."
                )}
              />
              <SymbolRow
                symbol="st.radio(label, options, index=0, key=None, horizontal=False)"
                meaning={t("One choice out of a few, all shown at once; returns the selected option (None with index=None until one is picked).")}
              />
              <SymbolRow
                symbol="st.info(body)  st.success(body)  st.warning(body)  st.error(body)"
                meaning={t("A blue / green / yellow / red message box. Each takes an optional icon=, e.g. icon=\"✅\".")}
              />
              <SymbolRow
                symbol="st.progress(value, text=None)"
                meaning={t(
                  "A progress bar, right where it's called: value is 0-100 (an int) or 0.0-1.0 (a float), text an optional label. Returns the bar -- bar.progress(value, text=...) moves it in place and bar.empty() removes it. Cheap enough to call once per row."
                )}
              />
              <SymbolRow symbol="st.write(*args)" meaning={t("Same as print().")} />
              <SymbolRow
                symbol="st.session_state"
                meaning={t(
                  "A dict (both state.foo and state[\"foo\"] work) for remembering anything else across reruns, e.g. a counter -- not just what the widgets above already track for you."
                )}
              />
            </Table.Tbody>
          </Table>
          <Text size="sm" c="dimmed">
            {t(
              "Two widgets sharing a label share a key too, and so silently share one value -- give them distinct labels, or pass key= yourself, if that's not what you want."
            )}
          </Text>
          <Code block>
            {'if "count" not in st.session_state:\n'
              + '    st.session_state.count = 0\n'
              + 'if st.button("Click me"):\n'
              + '    st.session_state.count += 1\n'
              + 'st.write("Clicked", st.session_state.count, "times")'}
          </Code>
        </Section>

        <Section title={t("Changing data")}>
          <Text size="sm">
            {t(
              "Only a Gramplet (not a View Gramplet) with Allow data changes turned on in this editor. Change a record the way you'd change any Python object -- it's the same API as Gram.py Script on Gramps desktop. Here in the editor every run is a dry run: nothing is saved, and the result lists what would change. To save, run it from the Gramplets menu and click Save these changes below its preview (Editor rights or above); Undo there takes the changes back."
            )}
          </Text>
          <Table verticalSpacing={6} withRowBorders={false}>
            <Table.Tbody>
              <SymbolRow
                symbol="record.field = value"
                meaning={t(
                  "Changes a field, nested ones too (person.primary_name.first_name = ...). So do list edits (.append(), .pop(), ...) and any set_*() method, e.g. person.set_privacy(True)."
                )}
              />
              <SymbolRow
                symbol='new("Tag", name="Strays")'
                meaning={t(
                  "Makes a new record of any type (\"Person\", \"Family\", \"Event\", \"Place\", \"Source\", \"Citation\", \"Repository\", \"Media\", \"Note\", \"Tag\"), with the fields given. Change it like any other record. It's saved with its group and gets its Gramps ID then. Until it's saved, searches don't find it; use the record new() returned."
                )}
              />
              <SymbolRow
                symbol="delete(record)"
                meaning={t(
                  "Deletes a record. Doesn't remove references to it from other records -- the summary says how many there still are."
                )}
              />
              <SymbolRow
                symbol="begin_changes(message)  end_changes()"
                meaning={t(
                  "Optional: groups the changes in between under that message, saved together as one transaction when end_changes() is reached -- if the server refuses it (say, someone else changed one of its records meanwhile), none of the group is saved. Without them, the whole run is one group named after the Gramplet, saved when the run ends."
                )}
              />
            </Table.Tbody>
          </Table>
          <Text size="sm" c="dimmed">
            {t(
              "Records from people() and the other plural functions, get_raw_object(), get_object(), get_selected() and db.* can be changed; filter() results can't, since they hold only some fields. Every changed record is checked against its Gramps schema first -- an invalid value stops the run with the field that's wrong. Searches (filter(), count(), where=) still see the tree as it was before the run's changes."
            )}
          </Text>
          <Code block>
            {'for person in people("len(citation_list) == 0", limit=None):\n'
              + '    person.private = True'}
          </Code>
        </Section>

        <Section title={t("Drawing graphics")}>
          <Text size="sm">
            {t("html() also takes a chart library's own SVG output, e.g. pygal (pre-bundled -- a plain import works offline, no PyPI round trip):")}
          </Text>
          <Code block>
            {'import pygal\n\n'
              + 'chart = pygal.Pie()\n'
              + 'chart.add("Female", 12)\n'
              + 'chart.add("Male", 15)\n'
              + 'html(chart.render())'}
          </Code>
        </Section>

        <Section title={t("The where argument")}>
          <Text size="sm">
            {t(
              "where (used by people()/families()/etc.) is written in Gramps Object Query Language -- the exact same syntax as the search box on each list. Click the (i) button next to a list's own search box (People, Family, ...) for that record type's field names and worked examples; the building blocks below are the same everywhere."
            )}
          </Text>
        </Section>

        <GoqlSyntaxReference />
      </Stack>
    </Modal>
  );
}
