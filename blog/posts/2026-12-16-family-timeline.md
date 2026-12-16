---
title: 📏 A family on one time line
summary: The new Family Timeline Gramplet draws a family's lives as bars on one shared time line, so you can see at a glance how old everyone was when the children were born, when the family moved, and when someone died.
author: Doug Blank
---

How old was your grandfather when his youngest child was born? Was your
great-grandmother still alive when her first grandchild arrived? How
old were the children when the family moved to the city? Those answers
are all in your tree, but they're spread across a dozen records and a
lot of subtraction.

José Luís Borges, who also created
[Contextual Family Trees](contextual-family-trees.html), had the same
questions about his own family. To answer them, he drew what he calls a
[nuclear family's timeline](https://revealinginformation.blogspot.com/p/nuclear-familys-timeline.html):
his grandparents and their children as bars on one time line, with
everyone's age written in at each event. It's a simple idea that makes
a family's story readable at a glance.

The new **Family Timeline** Gramplet in Gramps Connect draws that chart
from your tree.

![Family Timeline for George II and Caroline of Ansbach: their two bars at the top joined by the blue marriage line labelled "1705 – Herrenhausen", and below them bars for their children Frederick, Anne, Mary and Louisa, each with their spouse and children inside, and everyone's age written under each bar at each family event](img/family-timeline-chart.jpg)
*George II, Caroline of Ansbach and their children, in a test tree of European royalty.*

## What it shows

Each person is a bar running from birth to death, on a shared time line
of years.

- **The parents are at the top**, with the homes they lived in before
  they married written inside their bars.
- **The marriage** is a blue line down through the chart, labelled with
  its date and place. The homes the family moved to afterwards are
  labelled along the top, each with its own line.
- **The children are below**, oldest first. Inside each child's bar are
  the people they married and the children they had, so you can see the
  next generation starting.
- **Ages at every family event.** Under each bar is that person's age
  at each event in the family: a brother's or sister's birth, a move, a
  parent's death. You can read across one line in time and see how old
  everyone was.

Homes come from Residence events and addresses, so the more of those
your tree records, the more of the family's story shows up.

Not every life is fully known. Someone with no death recorded is drawn
up to today if they could still be living (born less than your **Living
age limit** ago, in Preferences). Otherwise their bar stops at the last
thing known about them and trails off in a dashed outline, a quiet
reminder of where the research could go next. People with no dates at
all are listed under the title.

Click anyone in the chart to open them.

## Using it

Open **Gramplets → Gramplet Store**, find Family Timeline, and click
**Install**. It appears below the list in the People and Families
views, and redraws whenever you select something:

- **Select a family** to draw its parents and children.
- **Select a person** to draw one of their families: the one they made
  themselves first, then the one they were born into. A **Family** menu
  under the chart switches between them.
- **Select several families** (Ctrl+click or Shift+click) to draw them
  one under another, oldest first, on the same years. You can see, for
  example, which of a couple's children were raising families at the
  same time, or follow a family down three generations.
- **Select several people** to compare their lives, a bar each, with
  everyone's age at the others' births and deaths. They don't have to
  be related: try a group of neighbors from a census, or the witnesses
  at a wedding.
- **Select nothing**, and it draws your Home person's family.

Up to 10 families or 30 people are drawn at once; more than that makes
the chart too tall to read.

Like the other charts, you can zoom and drag around in it, expand it
into its own window, and save it as an image or a document to print.

![Family Timeline for two families on one time line: George II and Caroline of Ansbach with their children at the top, and below them their son Frederick, Prince of Wales, with Augusta of Saxe-Gotha and their son George](img/family-timeline-several.jpg)
*Two families selected: George II's, and his son Frederick's. Frederick's bar sits over the same years in both.*

## Gramps' own drawing tools

Unlike Contextual Family Trees, which runs José Luís's own code, Family
Timeline is new code written for Gramps Connect, following his design.
It's written as an ordinary Gramps Gramplet: it reads the tree the way
any Gramps addon does, and draws with Cairo and Pango, the same drawing
tools Gramps uses on the desktop. That's what the
[recent work on Gramplets](contextual-family-trees.html) made
possible, and it means the same drawing code could one day run in Gramps
itself.

Every chart links back to his page, under the drawing. Thanks again to
José Luís for the idea. His blog,
[Revealing information](https://revealinginformation.blogspot.com/),
has more of his genealogy charts, including the
[Contextual Family Tree](https://revealinginformation.blogspot.com/p/the-contextual-family-tree.html)
and a
[tool for seeing consanguinity](https://revealinginformation.blogspot.com/p/visac-interactive-tool-for-visual.html).

## Try it

- [Download Gramps Connect](https://github.com/dsblank/gramps-connect/releases/latest)
  for Windows, macOS or Linux.
- The [Gramplets](https://github.com/dsblank/gramps-connect/wiki/Gramplets#the-family-timeline)
  page in the documentation describes Family Timeline and the other
  Gramplets in the Store.
- Ideas and problems go to the
  [Gramps Connect issues](https://github.com/dsblank/gramps-connect/issues)
  or the
  [Gramps Discourse forum](https://gramps.discourse.group/c/gramps-connect/35).
