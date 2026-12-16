# To use this, in the Gramplet Editor:
# 1. Enter a Name -- this is the tab label -- like "To Do"
# 2. Enter a Description, like "The To Do notes attached to the selected person"
# 3. Select View: Person
# 4. Turn on Re-run automatically
# 5. Place the following as Code:

person = get_selected()

if person is None:
    html("<i>A person is not selected</i>")
else:
    name = person.primary_name
    full_name = f"{name.first_name} {' '.join(s.surname for s in name.surname_list)}".strip()
    html(f"<h3>To Do for {full_name}</h3>")

    from gramps.gen.lib import NoteType

    todo_notes = []
    for note_handle in person.note_list:
        note = db.get_note_from_handle(note_handle)
        if note.type == NoteType.TODO:
            todo_notes.append(note)

    if todo_notes:
        set_column_titles("To Do", "Text")
        for note in todo_notes:
            snippet = note.text.string.strip().replace("\n", " ")
            if len(snippet) > 200:
                snippet = snippet[:200] + "..."
            row(note, snippet)
    else:
        html("<i>No To Do notes recorded for this person</i>")
