---
title: Use your Gramps family tree, as it is
summary: Gramps Connect on your own computer can now open the family tree you already keep in Gramps, with the same database and the same photos. Nothing is exported, imported or copied, so changes you make in either program are in the other one too.
author: Doug Blank
thumbnail: img/use-family-tree-from-gramps.png
---

This morning [stuck](https://gramps.discourse.group/u/stuck/summary) asked what they called a
[really basic question](https://gramps.discourse.group/t/a-really-basic-question-about-gramps-connect/10315)
on the Gramps forum. In fact, it's a great question! They had installed Gramps Connect on their Windows
laptop, next to a copy of the family tree they keep in Gramps. They
wanted to try the new [pasted citations](paste-a-citation.html) on their
real tree. How, they asked, do I get Gramps Connect to read my Gramps
data? Do I really have to export it from Gramps, import it into Gramps
Connect, and then do the same thing in reverse to get my new citations
back?

Until today, yes, unless you set up a way to keep two copies in step,
such as [syncing with Gramps Web](https://www.grampsweb.org/administration/sync/)
or [GrampsWebApiDB](https://gramps.discourse.group/t/i-made-a-thing-grampswebapidb/9802). That's a lot of work for something that should be
simple, and they weren't missing anything. Now there's a better answer:
Gramps Connect on your own computer can use the tree you already keep in
Gramps, exactly as it is.

## One tree, two programs

Gramps keeps each family tree in a folder of its own: a database file,
plus a folder of photos and documents somewhere on your computer. Gramps
Connect can now use both of them directly. Nothing is exported,
imported or copied. Add a citation in Gramps Connect and it's in Gramps
the next time you open the tree there; fix a date in Gramps and Gramps
Connect shows the fix.

Open **Family Trees → Manage Family Trees…** and click **From Gramps…**:

![The Family Trees window in Gramps Connect, listing four trees, with buttons on the right for New, From Gramps, Rename and Disable](img/family-tree-manager.png)
*The Family Trees window, with the new From Gramps… button.*

Gramps Connect looks where Gramps keeps its trees and lists them, with
how many people each one has. Pick one, and Gramps Connect fills in the
tree's media folder for you, the same one Gramps uses. Keep your trees
somewhere else? **Choose…** opens your computer's own folder window, so
you can point it at any tree and any media folder.

![The Use a family tree from Gramps window, listing the trees found in Gramps with their folders and number of people, with a family tree folder and a media folder below, each with a Choose button, and a note that this tree has no media folder but can still be used](img/use-family-tree-from-gramps.png)
*Picking a tree from Gramps. Before anything happens, it says what to expect, such as how many of the tree's photos can be shown.*

Click **Use this tree**, and it joins your other trees. A small
**Gramps** label shows which ones are shared with Gramps:

![The Family Trees window again, now listing five trees, four of them marked with a Gramps label](img/from-gramps.png)
*Trees marked Gramps are the ones Gramps Connect shares with Gramps.*

Select it like any other tree, and that's it.

## Taking turns

Two programs changing the same tree at the same moment would be asking
for trouble, so they take turns. While Gramps has the tree open, Gramps
marks it as locked, and Gramps Connect shows **Read-only: locked by
Gramps** at the top. You can still look around, search and make charts,
but you can't change anything until you close the tree in Gramps.

When you do close it, Gramps Connect notices whatever you changed in
Gramps, brings its search up to date, and offers to reload so you see
the changes.

Every so often Gramps leaves a lock behind, for example if it was
closed suddenly. Opening and closing the tree in Gramps clears it. Or
click the read-only label and choose **Unlock…**: it tells you who locked
the tree and when, and asks before removing the lock.

## Your tree stays yours

A few promises, because this is your real family tree:

- **Gramps Connect never upgrades your tree.** It works with trees from
  Gramps 6.0. If you later move to a newer Gramps and it upgrades the
  tree, Gramps Connect says it can't open it and leaves it alone.
- **Your photos stay where they are.** Gramps Connect shows the photos
  and documents whose paths in Gramps are relative to the media folder.
  It never rewrites your paths, so ones it can't follow simply show as
  missing. (Gramps' own Media Manager can convert full paths to relative
  ones, if you'd like them to appear.)
- **Stopping is safe.** **Stop using…** removes the tree from Gramps
  Connect and leaves every file exactly as it was.

The one thing to know: changes you make in Gramps don't appear in Gramps
Connect's History, so undo those in Gramps. History is a list Gramps
Connect keeps of its own changes, with each record as it was before, and
that's what makes Undo possible. Gramps keeps its own undo list in
memory and forgets it when you close the tree, so Gramps Connect only
ever sees the result, not the change itself.

## Try it

- [Download Gramps Connect](https://github.com/dsblank/gramps-connect/releases/latest)
  for Windows, macOS or Linux. This is for Gramps Connect on your own
  computer; a shared tree on a server works differently.
- [Using a family tree from desktop Gramps](https://github.com/dsblank/gramps-connect/wiki/Installing#using-a-family-tree-from-desktop-gramps)
  in the documentation has all the details.
- I don't have a Windows or Mac computer to test on, so if you try it
  there, please tell me how it goes on
  [GitHub](https://github.com/dsblank/gramps-connect/issues) or the
  [Gramps Discourse forum](https://gramps.discourse.group/c/gramps-connect/35).
  And as with anything new, keep a backup of your tree.
