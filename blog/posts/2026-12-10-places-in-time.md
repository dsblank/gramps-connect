---
title: Places that changed over time
summary: Towns get new names and borders move. Gramps Connect can now show your places as they were in any year, chart a place's whole history, bring that history in from GOV, and record a boundary change for many places at once.
author: Doug Blank
thumbnail: img/places-in-time-chart.jpg
---

A family tree's places don't stay put. The town of Ohlau, in Prussian
Silesia, has been Oława in Poland since 1945. Holland was one province
until 1840, then two. Croydon was in Surrey until 1 April 1965, then in
Greater London. Gramps has always been able to record all of this: each
place name and each "enclosed by" link can carry a date. But seeing those
dates, and keeping them up to date, has been hard work.

It started with a request from **GeorgeWilmes** on GitHub
([issue #67](https://github.com/dsblank/gramps-connect/issues/67)) for a
way to see a place's hierarchy over time. To learn how other people
record changing places, I ran a
[survey on the Gramps forum](https://gramps.discourse.group/t/survey-how-do-you-record-place-names-and-boundaries-that-changed-over-time/10332).
Everyone who answered puts dates on place names and enclosing places, and
the replies brought up a lot more than I'd asked about. Thank you to
everyone who joined in. This post goes through what's been added in
answer, and at the end lists what isn't solved yet, and why.

The pictures are from a small demo tree made for this post, with real
history from GOV for Oława.

## A place's whole history on one chart

GeorgeWilmes asked to see a place's names and enclosing places as they were
when his ancestors lived there, and as they are today. The new **Places
in time** chart shows that. Open a place and choose **Graphs**.

![The Places in time chart for Oława: at the bottom the town, called Oława (Ohlau); above it two lines, "to 1945" up to Ohlau and "from 1999" up to Oława, then on up through counties, Breslau, Schlesien, Niederschlesien and Preußen to the German Empire on the left, and through Powiat oławski and Województwo dolnośląskie to Poland on the right](img/places-in-time-chart.jpg)
*Oława's history: its German hierarchy on the left, until 1945, and its Polish one on the right. Each line carries the dates of that link.*

The place sits in the middle, with every place it was ever inside above
it and the places inside it below. Each line is labeled with its dates, and each card shows the place's
name with its other names in brackets.

Turn on **Select time span** above the chart and pick a year, and the
chart shows only the names and links in effect then. Drag the two
handles apart for a range of years, and everything from those years
appears.

![An animation of the chart for Oława: at 1900 a single line of places up to the German Empire; as the end of the time span moves to 1925 and 1940, Niederschlesien and the other places it was in join; at 2005 the Polish places on the right appear too](img/places-in-time-span.gif)
*Starting at 1900 and widening the time span to 1925, 1940 and 2005.*

## The Places hierarchy, as it was in a year

The same **Select time span** control is above the Places hierarchy.
Choose 1900, and Ohlau is listed inside Prussia, with the name it had
then. Choose 2000 and it's Oława, inside Poland. A range was the
survey's clear favorite over a single year, so you can drag the handles
apart here too; a place then shows its name at the end of the range, with
its earlier names in grey: "Oława (Ohlau)".

![The Places hierarchy with the time span at 1900: the tree on the left open down through German Empire, Preußen, Schlesien, Breslau and three levels of Ohlau; the tiles show Ohlau, City, to 1945, with a map](img/places-ohlau-1900.jpg)
*1900: the town is Ohlau, inside the German Empire.*

"About" dates count for a few years either side, as most of the survey
asked: 50 by default, as in Gramps, and you can change that under
**"About" dates reach** in Settings.

## Finding the holes

**emyoulation** asked for a way to find the holes: the years where
Gramps would print "?" in a title because a place has no name, or no
enclosing place, in effect. While the time span is on, those places are
gathered into a folder at the top, **Missing a name or enclosing place**,
and each tile says which is missing.

![The folder Missing a name or enclosing place in 1829–1830, with tiles for German Empire (no name in 1829–1830), Greater London, Niederschlesien, Noord-Holland, Ohlau, Oława, Poland and more, each saying "Not inside any place in…" or "No name in…"](img/places-missing.jpg)
*In 1830, Noord-Holland and Zuid-Holland don't exist yet, and GOV's dates leave one of the Ohlaus with nothing above it.*

emyoulation also suggested checking two cases in particular: today's
hierarchy, and the hierarchy with no date at all. Move the time span to
this year for the first. Turn it off for the second: every name and
link then shows, whatever its date.

## Bringing the history in from GOV

Typing in a place's history by hand is the slow part. For places in
Central Europe, [GOV](https://gov.genealogy.net/), the Geschichtliches
Orts-Verzeichnis of the Verein für Computergenealogie, already has most
of it. In the place editor, next to **Look up on Wikidata…**, there's now
**Look up in GOV…**.

![The Look up in GOV dialog with "Oława" typed in, listing GOV's matches: two municipalities, a city, a deanery and two churches](img/places-gov-search.jpg)
*Search by name, or paste a GOV link or id.*

Pick the place and you see every place GOV has above it, with the
years of each link. Places already in your tree are matched rather than
added twice, and only gain what they're missing. Church places, court
districts and civil registry offices can be included too.

![The next step: German Empire, Norddeutscher Bund, Preußen, Schlesien, Niederschlesien and Poland, each marked NEW, with their dated links and a place type for each](img/places-gov-review.jpg)
*GOV's history for Oława, before it's added to the tree.*

**Add to tree** saves it all as one change, with **Undo**, and cites GOV
as the source. The Oława chart above came from this, in a few seconds.

## Recording a boundary change

The most common story in the survey was a boundary change that touches
many places at once. **Nick-Hall** remembered Enno's example: when
Holland split into North and South Holland, every town had to have its
enclosing place edited, one at a time. **Cynwrite** has counties that
broke up into several, **DougRB** called London and Greater London "a
nightmare", and **DaveSch** has just learned that two Danish regions
merge on 1 January 2027.

Now, with **Select time span** on, moving places records the change from
a date. Select the towns, drag them onto their new province, and say when
it happened:

![An animation in the Holland folder at 1839–1840: Alkmaar, Amsterdam, Haarlem and Hoorn are selected and dragged onto Noord-Holland in the tree; a Starting when? box opens and 1840 is typed in; after Move, the four towns show "to 1839" in Holland and Noord-Holland opens with them inside, "from 1840"](img/places-dated-move.gif)
*Holland, 1840: four towns move into Noord-Holland.*

Each town's link to Holland now ends the day before ("to 1839"), and
its new link to Noord-Holland starts on that date ("from 1840"). For a
full date, such as 1 April 1840, the old link ends on 31 March. The
towns' titles follow, and the whole move is one change, with **Undo** in
the notice.

![The four towns inside Holland after the move, each now marked to 1839, with the notice Moved 4 places into Noord-Holland from 1840 and its Undo link](img/places-dated-move.jpg)
*After the move: still in Holland until 1839.*

Links whose dates can't simply be cut off, such as "about 1700" or a
range, are left alone, and those places stay selected so you can check
them by hand. Holding Ctrl as you drop adds the new place from that date
without ending the old one.

### Places from several counties at once

Greater London took parts of Middlesex, Kent, Surrey and Essex, so its
towns aren't in one folder to start with. Tag them first, with a tag
named "Places: " and a name, here "Places: Greater London 1965", and the
tag becomes a folder in the hierarchy (more on these below). Open it,
select its places, and move them with **Move to…**, which now has a
**Starting** box:

![The Move 7 places to… dialog over the Greater London 1965 tag folder, with Greater London chosen and Starting set to 1 April 1965; seven towns selected behind it](img/places-move-to-starting.jpg)
*Bromley, Croydon, Enfield, Harrow, Kingston upon Thames, Romford and Uxbridge, moved together.*

Coming from a tag folder, each town's link to its county ends, since
that's the link of the same type as Greater London. Bromley leaves Kent,
Croydon leaves Surrey, and so on, in one change. As they leave the tag
folder, the tag comes off.

![Greater London open in 1965–1966: a map of London with seven pins, and tiles for Bromley, Croydon, Enfield, Harrow, Kingston upon Thames, Romford and Uxbridge, each a Town from 1 Apr 1965](img/places-greater-london.jpg)
*Greater London from 1 April 1965.*

## Tag folders, for grouping places

**DaveSch** described a trick many people use: an enclosing place dated
"1/1/1", so the link never fits a real date. It keeps places tidy
without changing their titles. He uses it for two different things.

The first is grouping: the world's oceans under "Oceans", top-level
places under "Germany Aggregate", and "Orphaned Places" for odd ones that
no longer exist. A tag now does that without a made-up place: any tag
named "Places: " and a name is shown as a folder in the Places hierarchy.
Drag places into it to tag them, and out of it to untag them.

![The top of the Places hierarchy: folders for England, German Empire, Netherlands, Norddeutscher Bund, Poland and USA, and two tag folders, Oceans with 3 places and Greater London 1965](img/places-tag-folders.jpg)
*"Oceans" and "Greater London 1965" are tags, shown as folders.*

The second is keeping a place out of its title: Harvard University kept
under Cambridge, Massachusetts, but titled just "Harvard University".
Gramps Connect now handles those "1/1/1" links the way Gramps does. The
place stays in the hierarchy under Cambridge for every year, it isn't
counted as a hole, and the title leaves Cambridge out.

![Cambridge open in the Places hierarchy, with Harvard University's tile marked 1 Jan 1; its side panel titled just Harvard University, with the full hierarchy USA, Massachusetts, Middlesex County, Cambridge shown below](img/places-organizing-link.jpg)
*Harvard University, under Cambridge but titled on its own.*

## What isn't solved yet

Some of what came up in the survey needs a change to Gramps itself.
Gramps Connect shares its trees with Gramps desktop, and it has to keep
the same data model and build the same titles. Here's what's still open,
and why.

- **A note and citation for a name change** (**Brinycoolie**): why a
  place was renamed, and the source that says so. In Gramps, a place's
  name can't carry notes or citations; only the place itself can. For
  now, a note on the place is the nearest thing. A real fix means
  Gramps' place names gaining notes and citations.
- **A city inside more than one district at once** (**Nick-Hall**). When a
  place is inside two places at the same date, Gramps' title can only
  follow one of them, and the workarounds are skipping a level or
  keeping two copies of the city. Most people in the survey keep more
  than one hierarchy, such as civil and church, and those who keep them
  as several enclosing places of one place run into the same thing. Gramps Connect already lists such a place under each
  of its enclosing places, but to title it properly the link needs a
  kind (civil, church, or one just for grouping). That's a change to
  Gramps' data model, which I'd like to propose there.
- **"Los Angeles County" rather than "Los Angeles" in titles**
  (**DaveSch**). This is up to the place title format, which Gramps
  Connect takes from Gramps so that titles match. It's a change for
  Gramps' place format.
- **GEDCOM-L `_LOC` records** (**hartenthaler**), which webtrees and many
  German programs use to share dated place hierarchies. Gramps' GEDCOM
  import reads past them today. Gramps Connect imports through Gramps'
  own importers, so this belongs in Gramps' GEDCOM support, which, as
  **Nick-Hall** says, aims to stay consistent with GEDCOM-L.
- **Place groups** (**romjerome**, **Nick-Hall**): marking a type as a
  populated place or an administrative region, which would help with
  titles and with the place format's Levels setting. Gramps Connect uses
  such groups only when looking up in GOV, for now. The clearer tooltip
  for Levels is a change to Gramps desktop, already proposed there.
- **Choosing the language of the chart's names** (**GeorgeWilmes**). The Places in
  time chart shows each place's main name, with the others in brackets.
  Picking a language for the whole chart isn't built.

## Try it

- [Download Gramps Connect](https://github.com/dsblank/gramps-connect/releases/latest)
  for Windows, macOS or Linux.
- The [Data Model and Editing](https://github.com/dsblank/gramps-connect/wiki/Data-Model-and-Editing)
  page in the documentation covers the time span, the Missing folder,
  tag folders, GOV and boundary changes, and
  [Charts](https://github.com/dsblank/gramps-connect/wiki/Charts#places-in-time)
  covers the Places in time chart.
- Questions and ideas are welcome on
  [GitHub](https://github.com/dsblank/gramps-connect/issues) or in the
  [survey thread](https://gramps.discourse.group/t/survey-how-do-you-record-place-names-and-boundaries-that-changed-over-time/10332)
  on the Gramps forum.
