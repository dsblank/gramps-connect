# To use this, in the Gramplet Editor:
# 1. Enter a Name -- this is the tab label -- like "Events"
# 2. Enter a Description, like "Every event the selected person takes part in, with role, date and place"
# 3. Select View: Person
# 4. Turn on Re-run automatically
# 5. Place the following as Code:

person = get_selected()

if person is None:
    html("<i>A person is not selected</i>")
else:
    name = person.primary_name
    full_name = f"{name.first_name} {' '.join(s.surname for s in name.surname_list)}".strip()
    html(f"<h3>Events for {full_name}</h3>")
    if person.event_ref_list:
        set_column_titles("Event", "Role", "Type", "Date", "Place")
        for event_ref in person.event_ref_list:
            event = db.get_event_from_handle(event_ref.ref)
            place = db.get_place_from_handle(event.place) if event.place else None
            row(event, str(event_ref.role), str(event.type), event.date, place)
    else:
        html("<i>No events exist for this person</i>")
