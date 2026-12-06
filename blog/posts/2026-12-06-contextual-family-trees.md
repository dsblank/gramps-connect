---
title: Contextual Family Trees, and Gramps Gramplets in your browser
summary: Contextual Family Trees, a Gramplet written for Gramps, now runs in Gramps Connect without changes. Making that possible opens the door to many more of the Gramplets people have written for Gramps.
author: Doug Blank
---

A few weeks ago, José Luís Cabral de Moura Borges
[introduced Contextual Family Trees](https://gramps.discourse.group/t/introducing-the-contextual-family-tree-cft-gramplet-beta-0-9-1/10288)
on the Gramps forum. It's an ancestor chart built around a couple: the
selected person and their partner at the bottom, with their parents,
grandparents and earlier generations above them, each generation shown
as couples. What makes it different from an ordinary ancestor chart is
the context it adds to every couple. Each person's box is as tall as
their life was long, so you can compare lifespans at a glance. Small
marks below each couple stand for their children, in birth order, so
you can see how big each family was and who died young. Gaps in your
research show up too, such as a person with no dates, drawn as a dashed
box. José Luís introduced the
design in a [research paper](https://doi.org/10.1177/1473871619845095)
in 2019.

![Contextual Family Trees showing George V and Mary of Teck at the bottom, with three generations of their ancestors above them as couples, each person's box as tall as their life was long](img/cft-chart.jpg)
*George V and Mary of Teck, with three generations of their ancestors.*

Contextual Family Trees was written for Gramps, the desktop program. It
now also runs in Gramps Connect, in your web browser, and it
runs José Luís's own code, unchanged. This post is about what that took,
and why it matters for far more than one chart.

## Using it in Gramps Connect

In Gramps Connect, open **Gramplets → Gramplet Store**, find Contextual
Family Trees, and click **Install**. It appears in Gramps Connect's
People view, below the list. Select a person, and the chart is drawn for
them and their partner; select someone else, and it redraws. Below the
chart you can choose how many generations to show, and, for someone with
more than one partner, which couple to draw.

(If you use Gramps itself, José Luís's addon installs there too: see his
[project page](https://github.com/jlmborges/ContextualFamilyTrees) for
how.)

Inside the drawing in Gramps Connect:

- **Click a person** to see their birth, marriages and death, with
  buttons to edit them or to move the chart to them.
- **Double-click a person** to move the chart to them straight away.
- **Scroll to zoom and drag to move around**, as in the other charts.
  The buttons in the corner zoom in and out, fit the whole family back
  in view, and save the drawing as an image or as a document to print.
- **Expand it into its own window**, which you can move, resize, or
  dock to the side of the screen while you work elsewhere.

![Clicking Mary of Teck in the chart shows a small window with her birth, marriage and death, and buttons to edit her or make her the root of the chart](img/cft-person-popup.jpg)
*Clicking a person shows their details.*

The Store entry credits José Luís as the author, links to his help page
and his project, and shows the license his work is shared under.

![The Gramplet Store entry for Contextual Family Trees, showing its author, version, license, links to its help and homepage, and the version of his project it includes](img/cft-store-entry.jpg)
*The Store entry says who wrote it and exactly which version of his work it includes.*

The Gramplet's code comes straight from José Luís's own project. Gramps
Connect doesn't keep a copy of Contextual Family Trees that someone has
changed to make it work. When the Store is built, his files are taken
directly from his project, from a version he published, and packed into
the Gramplet unchanged. Only a short starting file is ours: it tells his
code which person is selected and shows what it draws. When he publishes
a new version, the Store can move to it the same way.

## Differences from the Gramps version

The chart itself is drawn by the same code in both programs, but the
controls around it are different, and some of what the Gramps version
offers isn't in Gramps Connect yet:

- **No Settings yet.** In Gramps, a Settings window changes how the
  chart looks: fonts, colors (including using your Gramps colors for
  men and women), lines, how names and dates are shown, and how tall a
  year of life is drawn. Gramps Connect uses the standard look for now.
  Only the number of generations and the maximum assumed age can be
  changed.
- **No annotations yet.** The Gramps version can add your own text to
  the chart.
- **No legend yet.** The Gramps version has a Legend button explaining
  each mark. Until Gramps Connect has one, his
  [help page](https://github.com/jlmborges/ContextualFamilyTrees/blob/main/source/CFTGramplet/Help.md#understanding-the-visualization)
  explains them.
- **Only in the People view.** In Gramps it can be added to the People,
  Relationships and Charts views. In Gramps Connect it's in the People
  view, and not yet in Graphs.
- **Saving the chart works differently.** The Gramps version has its own
  Save As window, with its own page layouts and choices for the title
  and legend. In Gramps Connect, the chart uses the same Export image
  button as the other charts, which saves the whole chart or what's on
  screen, as an image or as a document to print.

Some of these may come as more of Gramps is rebuilt for the browser (see
below). For now, his help page describes the Gramps version, so not
everything in it applies here.

## Why this was hard

Gramps is written in Python, and Gramps Connect can run Python too: a
version of Python that runs inside your web browser, the same one that
runs the Gramplets in the Gramplet Store. So in principle, a Gramplet
written for Gramps should run in Gramps Connect. In practice, almost
none could, for one reason: Gtk.

Gtk is the toolkit Gramps uses to put things on your screen. Every
window, button and list in Gramps is made with it, and so is every
drawing: Gtk draws with a library called Cairo, and lays out text with
one called Pango. A Gramplet written for Gramps writes its text into a
Gtk text box, or draws its chart with Cairo and Pango. Gtk is built for
desktop computers, and it can't run inside a web browser.

## Rebuilding the parts that matter

So Gramps Connect now has its own version of those parts of Gtk, written
for the browser. When a Gramplet asks Cairo to draw a line or a box, or
asks Pango to write a name in a certain font, it gets the same answers
it would get in Gramps. But instead of painting pixels in a desktop
window, the drawing is recorded as a picture the browser can show. The
browser measures the text, so names fit their boxes as they would in
Gramps. A name in the drawing becomes a link, so clicking a person works.
And because the result is a drawing rather than a photograph of one, it
stays sharp however far you zoom in.

The Gramplet can't tell the difference. As far as Contextual Family
Trees knows, it's drawing on a Gramps window.

This doesn't cover all of Gtk. Gramplets that build their own buttons,
lists and option panels still need more of it, and those parts will
come as Gramplets need them.

## Gramplets as Gramps writes them

Drawing was one piece. Three others were needed to run a Gramplet as
Gramps would.

**The Gramplet itself.** In Gramps, a Gramplet is built on a common
foundation that Gramps provides, which handles things like starting up,
noticing when you select a different person, and writing text with
links in it. Gramps Connect now provides that same foundation, so a
Gramplet that follows the Gramps pattern runs as it is. Some of the
simpler Gramplets that come with Gramps, such as Relatives, already do.

**The family tree.** A Gramplet in Gramps asks the database a question
and has its answer immediately, because the database is on the same
computer. In Gramps Connect, the tree lives on a server and answers
arrive over the network. Gramps Connect now lets Gramplet code ask its
questions the usual Gramps way, and fetches the answers behind the
scenes, gathering nearby records together so a whole family arrives at
once rather than one person at a time.

**Several files.** Larger Gramplets, Contextual Family Trees among them,
are made of several files that work together. A Gramplet in Gramps
Connect can now be a set of files, packed together into one zip file,
and the Store can assemble one from an author's own project, recording
exactly which version it uses.

## Sharing a Gramplet without the Store

A Gramplet doesn't have to come from the Store. Someone who has written
one can send its zip file to a cousin, a fellow researcher or their
family history society, by email or any other way they share files. The
tree's owner adds it with **Gramplets → Upload Gramplet Zip…**, and from
then on everyone using that tree has it.

![The Gramplets menu, with Gramplet Store, New Gramplet and Upload Gramplet Zip at the bottom](img/cft-gramplets-menu.jpg)
*Upload Gramplet Zip… adds a Gramplet someone has sent you.*
 Like any other change to the
tree, adding it can be undone from History.

That makes it easy to try a Gramplet with a few people before it's ready
for everyone, or to share one that's only useful to your own family.

## What this means going forward

Over the years, people have written a great many addons for Gramps:
charts, reports, research tools, Gramplets that each do one useful
thing. Until now, Gramps Connect could only run Gramplets written
specially for it, so all of that work was out of reach.

That's starting to change. Gramplets that write text, or draw with
Cairo and Pango, can now run with few or no changes. Others will need a
small change at the top, where they set up their window, while the rest
of their code stays the same. And as more of Gtk is filled in, more of
them will work as they are.

It also matters for the people who write Gramplets. Someone who writes a
Gramplet for Gramps can now reach Gramps Connect users too, from the
same code, without learning a different way of doing things or keeping
two versions in step.

## What's next

**More Gramplets.** Contextual Family Trees is the first. Next are more
of the Gramplets that come with Gramps, and the addons people use most.
Each one tried shows which part of Gtk or Gramps is still missing, and
filling that in helps every Gramplet that needs the same thing.

**Other stores.** Today Gramps Connect has one Gramplet Store. The plan
is to let it read others too, so that an author, a project or a family
history society could publish their own collection of Gramplets, and
people could add it alongside the main one.

**What's your favorite?** Is there a Gramplet or addon you rely on in
Gramps that you'd like to use in Gramps Connect? Tell us which one, and
what you use it for. That's the best way to decide what comes next.

**Where to send ideas.** Ideas about the chart itself, such as how
something is drawn or what it should show, are best sent to José Luís,
on the [Gramps forum](https://gramps.discourse.group/t/introducing-the-contextual-family-tree-cft-gramplet-beta-0-9-1/10288)
or on [his project](https://github.com/jlmborges/ContextualFamilyTrees/issues).
Anything about how it works in Gramps Connect, such as the differences
above, goes to the
[Gramps Connect issues](https://github.com/dsblank/gramps-connect/issues).

Thanks to José Luís for Contextual Family Trees, and for agreeing to
have it included this way, straight from his own project.

## Try it

- [Download Gramps Connect](https://github.com/dsblank/gramps-connect/releases/latest)
  for Windows, macOS or Linux.
- The [Gramplets](https://github.com/dsblank/gramps-connect/wiki/Gramplets)
  page in the documentation covers the Store, View Gramplets, drawings
  and uploading a Gramplet in more detail.
- Contextual Family Trees has its own
  [help page](https://github.com/jlmborges/ContextualFamilyTrees/blob/main/source/CFTGramplet/Help.md)
  (written for the Gramps version) and
  [project](https://github.com/jlmborges/ContextualFamilyTrees).
  Suggestions for the chart go to José Luís, on the
  [forum](https://gramps.discourse.group/t/introducing-the-contextual-family-tree-cft-gramplet-beta-0-9-1/10288)
  or [his project](https://github.com/jlmborges/ContextualFamilyTrees/issues).
- Anything about how it works in Gramps Connect goes to the
  [Gramps Connect issues](https://github.com/dsblank/gramps-connect/issues).
  This work started as [issue 118](https://github.com/dsblank/gramps-connect/issues/118);
  tell us your favorite Gramplet there, or on the
  [Gramps Discourse forum](https://gramps.discourse.group/c/gramps-connect/35).
