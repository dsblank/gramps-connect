# Descendants Timeline, drawn by the Gramps addon's own code: Descendants
# Timeline (fast load) 1.2.3, Brian McCullough's fork of Philippe
# Pouliquen's Descendants Timeline (GPL-2.0-or-later). Its package,
# descendants_timeline_fast_load, is carried in this Gramplet without its
# desktop-only parts (the Gramps view, its window, scrolling and
# keyboard handling, and loading in the background). One change to the
# addon's code: year_frame_to_ordinals() in timeline_ticks.py no longer
# fails for someone born in the years 1-49 (a frame starting at year 0).

import math
import cairo
from gramps.gen.display.name import displayer as name_displayer
from descendants_timeline_fast_load.layout.represented_date_bounds import represented_date_bounds
from descendants_timeline_fast_load.navigation_controller import initial_viewport_transform
from descendants_timeline_fast_load.timeline_ticks import year_frame_to_ordinals
from descendants_timeline_fast_load.gramps_view_composition import load_compose_and_layout_timeline
from descendants_timeline_fast_load.viewport_controller import ViewportController
from descendants_timeline_fast_load.timeline_header_renderer import draw_timeline_header
from descendants_timeline_fast_load.timeline_renderer import (
    build_colored_person_life_bar_command, draw_temporal_guides, measure_person_label, render_viewport,
)
from descendants_timeline_fast_load.timeline_geometry import project_person_life_bar_selection_rectangle

WIDTH = 1200
HEADER = 36  # the addon's year header is drawn 36 px tall


def person_bounds(cr, placement, transform, model):
    """The bar and its name, as (left, top, right, bottom) on screen."""
    rect = project_person_life_bar_selection_rectangle(placement, transform)
    boxes = [rect] if rect is not None else []
    command = build_colored_person_life_bar_command(placement, transform, model=model)
    if command is not None:
        cr.save()
        measured = measure_person_label(cr, command)
        cr.restore()
        if measured is not None:
            boxes.append(measured[1])
    if not boxes:
        return None
    return (min(b[0] for b in boxes), min(b[2] for b in boxes),
            max(b[1] for b in boxes), max(b[3] for b in boxes))


def draw(handle):
    model, layout = load_compose_and_layout_timeline(sync_db, handle, name_displayer.display)
    if not layout.person_placements:
        print("No descendants with dates to draw.")
        return
    # The whole chart at once: the addon's own first framing for the
    # years, and every row from the first to the last.
    controller = ViewportController(None, None)
    controller.allocate_width(WIDTH)
    controller.set_model_and_layout(model, layout)
    transform = controller.transform
    if transform is None:
        print("No one here has a date recorded, so there is no time line to draw.")
        return
    # The addon frames at most 500 years and scrolls to the rest; with no
    # scrolling here, a longer time line is fitted whole into the width,
    # in 50-year steps as the addon's own long frames are.
    first, last = represented_date_bounds(model, layout)
    shown = transform.screen_to_logical(WIDTH, 0)[0]
    if first.toordinal() < transform.origin_x or last.toordinal() > shown:
        x_start, x_end = year_frame_to_ordinals(math.floor(first.year / 50) * 50,
                                                math.ceil((last.year + 1) / 50) * 50)
        transform = initial_viewport_transform(x_start, x_end, WIDTH)
        transform.base_scale_x, transform.zoom_x = transform.zoom_x, 1.0
        controller.transform = transform
    top, bottom = controller._vertical_frame()
    transform.origin_y = top
    height = (bottom - top) * transform.zoom_y

    # Measure first: with no scrolling here, the drawing widens to the
    # last name that runs past the addon's first framing.
    measure = cairo.Context(cairo.ImageSurface(cairo.FORMAT_ARGB32, 1, 1))
    regions = [(placement, person_bounds(measure, placement, transform, model))
               for placement in layout.person_placements]
    width = max([WIDTH] + [int(b[2]) + 8 for _, b in regions if b is not None])

    surface = cairo.ImageSurface(cairo.FORMAT_ARGB32, width, int(HEADER + height))
    cr = cairo.Context(surface)
    # The addon draws dark text for a light theme: give it a light page.
    cr.set_source_rgb(1, 1, 1)
    cr.paint()
    draw_timeline_header(cr, transform, width)
    cr.translate(0, HEADER)
    draw_temporal_guides(cr, transform, width, height)
    render_viewport(cr, layout, controller)

    # Each person drawn becomes a link to them, named on hover.
    persons = model.data.persons
    cr.set_source_rgba(0, 0, 0, 0)
    for placement, bounds in regions:
        person = persons.get(placement.person_id)
        if bounds is None or person is None:
            continue
        left, top, right, bottom = bounds
        name = person.display_name.replace("\\", "\\\\").replace("'", "\\'")
        cr.tag_begin(cairo.TAG_LINK, f"uri='#/person/{placement.person_id}' title='{name}'")
        cr.rectangle(left, top, right - left, bottom - top)
        cr.fill()
        cr.tag_end(cairo.TAG_LINK)
    html(surface.to_svg())
    html('<div style="text-align:center;font-size:small;color:var(--mantine-color-dimmed)">'
         'Drawn by <a href="https://gramps.discourse.group/t/10244" target="_blank" rel="noopener">'
         'Descendants Timeline</a> by Philippe Pouliquen and Brian McCullough</div>')


# The selected person, else the Home person, else nothing to draw.
selected = get_selected()
person = selected if type(selected).__name__ == "Person" else get_home_person()
if person is None:
    print("Select a person, or set a Home person, to draw their descendants' time line.")
else:
    draw(person.handle)
