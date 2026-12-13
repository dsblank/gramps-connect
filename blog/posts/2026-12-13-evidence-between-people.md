---
title: 🔗 How do you know she was his mother?
summary: A birth record proves a birth, but some evidence is about the relationship itself, such as a stepmother, an adoption or a godparent. Gramps Connect now lets you open the link between two records and cite it, note it and describe it, from either end.
author: Doug Blank
thumbnail: img/links-lincoln-stepmother.jpg
---

In June 1860, Abraham Lincoln wrote a short autobiography for a
campaign biographer. He wrote it in the third person, and one sentence
in it is about a family, not about any one person in it:

> In the autumn of 1818 his mother died; and a year afterwards his
> father married Mrs. Sally Johnston, at Elizabeth-Town, Ky.—a widow,
> with three children of her first marriage. She proved a good and kind
> mother to A.

— Abraham Lincoln, autobiography written for John L. Scripps, about
June 1860. In Roy P. Basler, ed., *The Collected Works of Abraham
Lincoln* (New Brunswick, NJ: Rutgers University Press, 1953), vol. 4,
pp. 61–68. [Full text at the National Park
Service](https://www.nps.gov/liho/learn/historyculture/pressand-tribune.htm).

That sentence is evidence. But evidence of what? It isn't about
Sarah Bush Johnston's birth or death, or about Abraham's. It's about the
line between them: that she became his stepmother, and that she was a
mother to him. Most family trees have nowhere to put that.

Gramps does. In Gramps, the link between two records is a small record
of its own. A child's link to a family says how they're related to each
parent (by birth, adopted, a stepchild, fostered) and can carry its
own citations and notes. So can an association between two people, a
person's part in an event, and a person's place in a photo. It has
always been there, but on the desktop it sits a few dialogs deep, and
few people ever find it. In Gramps Connect it is now one click away,
and wherever you see 🔗, you're looking at a link rather than a record.

## Click the link, not the record

Open a record and the pane beside it lists everything it's connected to:
a family's children, a person's parents, events, associations, photos.
Click one of those rows and it opens below, without losing your place.

What's new is what opens. Click Abraham in his father and stepmother's
family, and the lower pane now starts with the relationship itself,
under a heading marked with 🔗: *🔗 Lincoln, Abraham as a child of
Lincoln, Thomas & Bush, Sarah*. Under that heading are its type (Birth
for his father, Stepchild for his mother) with a **Change** button, then
**Citations for this relationship** and **Notes on this relationship**,
each with its own "+" and "−". Abraham's own record follows below.

![The family of Thomas Lincoln and Sarah Bush, with Abraham's row selected. The lower pane starts with "Lincoln, Abraham as a child of Lincoln, Thomas & Bush, Sarah", marked Father: Birth, Mother: Stepchild, with a citation to the Collected Works of Abraham Lincoln and a transcript note under it](img/links-lincoln-stepmother.jpg)
*Lincoln's own words, cited on his link to his stepmother rather than on either of them.*

Before anything is added, the block says so: "Nothing yet says how we
know this. Add a citation to show where it comes from."

The same block opens from the other end. Start from Abraham, click the
family under his Parents, and you get the same relationship, with the
same citations.

If all you want to change is the type, such as Birth to Adopted, the 🔗
button on the row itself (**Edit relationship**) opens the same dialog
as **Change**, *Edit child relationship* for a child, without opening
anything below. Children, associations
and events all have it.

## Which links can carry evidence

Gramps decides what each kind of link can hold, and Gramps Connect
follows it:

- **A child in a family:** citations and notes. This is where adoption
  papers, guardianship records and a stepparent's will belong.
- **An association between two people:** citations and notes. A
  baptism register that names a godmother is evidence of that
  association.
- **A person's part in an event:** citations, notes and attributes. The
  attribute is often an age, such as "Age: 34" from a census, which
  belongs to that person in that event and to no one else.
- **A person in a photo:** citations, notes, attributes, and the region
  of the photo that shows them.

## Seeing where the evidence is

A row now counts a link's evidence separately from the record's, after
the same 🔗. On Abraham's own page, his second family is listed under
Parents as "Also a child in", and each parent there carries "🔗 1
citation, 1 note": the evidence for that relationship. When you're
checking a tree's sources, that tells you at a glance whether anything
backs the relationship, or only the people on either side of it.

![Abraham Lincoln's Parents section: Thomas Lincoln and Nancy Hanks marked Birth, and below them, under Also a child in, Thomas Lincoln and Sarah Bush marked Father: Birth, Mother: Stepchild, each with 1 citation, 1 note after a link mark](img/links-lincoln-parents.jpg)
*His birth parents, and below them the family he was also raised in, with the evidence for that link.*

The places that look for missing sources take these citations into
account too. The Gramplets that list people without sources count a
citation on a person's link to their parents, the Bibliography Gramplet
lists it, and an Evidence Board card counts citations "on its
relationships" in its Evidence.

## Stepchildren on the tree chart

Once the relationship type is recorded, the tree chart shows it.
Adopted children, stepchildren and foster children are drawn on a
dashed line to the parent they aren't related to by birth. Start the
chart from Sarah, and Abraham hangs from her on a dashed line, with his
own sons below him on solid ones.

![The tree chart starting from Sarah Bush: a dashed line joins her to Abraham Lincoln, and solid lines join him to his four sons](img/links-lincoln-step-chart.jpg)
*Sarah Bush and her stepson. The dashed line is the Stepchild link.*

A child listed in two of a parent's families still appears only once
under that parent, in the family where both are his birth parents.
Starting from his father, Thomas, Abraham appears once, on a solid
line, even though he's listed in both of Thomas's families.

The app knows the relationship by name, too. Open Sarah while Abraham
is your home person, and the top of her page reads "Bush, Sarah is
Lincoln, Abraham's stepmother."

## Adding the evidence quickly

Adding to a link works the same way as adding to anything else. The "+"
on **Citations for this relationship** lets you pick a citation that's
already in the tree, make a new one, or [paste a
citation](paste-a-citation.html) from a website. The picker now starts
with the records you used or opened most recently, so the census you
cited a minute ago is at the top before you type anything.

Each change is saved to the record that holds the link: the family, for
a child's link. So it's one change in that record's History, and you
can undo it from there.

## Try it

- [Download Gramps Connect](https://github.com/dsblank/gramps-connect/releases/latest)
  for Windows, macOS or Linux, open a family, and click one of its
  children.
- In the documentation,
  [Data Model and Editing](https://github.com/dsblank/gramps-connect/wiki/Data-Model-and-Editing#citing-a-parent-and-child-relationship)
  covers citing a parent and child relationship, an association, and a
  person's part in an event, and
  [Charts](https://github.com/dsblank/gramps-connect/wiki/Charts#adopted-step-and-foster-children)
  covers adopted, step and foster children on the tree chart.
- Questions and ideas are welcome on
  [GitHub](https://github.com/dsblank/gramps-connect/issues) or the
  [Gramps Discourse forum](https://gramps.discourse.group/c/gramps-connect/35).
