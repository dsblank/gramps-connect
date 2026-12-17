A world map coloured by how many people were born in each country: the
darker the country, the more births.

## How the country is found

A person's birth only points to a place, so the country is worked out
from that place:

1. The first place of type **Country** that the birthplace is inside
   (through its enclosing places, up to five levels).
2. Otherwise, the top level the birthplace is inside.
3. Otherwise, the last part of the place's name after a comma, as in
   "Lyon, Rhône, France".

The map recognises ordinary English country names ("France", "United
States"). A place named in another language or an old name ("Prussia")
isn't coloured, and isn't reported either, so a country missing from the
map may just be named differently. People whose birthplace has no name
at all are counted as skipped in the map's title.

## Who is counted

Everyone with a birthplace recorded. If the People list has a filter or
search applied, only those people.

To get more people on the map, give your places a hierarchy (a town
inside a county inside a country) and set each country's type to
Country.
