---
title: 👓 Viewer mode and Researcher mode
summary: Gramps Connect used to show everyone the genealogist's screen, and two forum threads explained why that puts people off. Now there are two modes. Viewer mode swaps rows and columns for cards with faces on them, and a first visit to a big tree is much lighter work.
author: Doug Blank
thumbnail: img/modes-viewer.jpg
---

When we designed Gramps Connect, we mirrored some of the original Gramps on
purpose. Many genealogists have used Gramps for years, and we wanted those moving
over to feel at home: the same kinds of records, in lists with rows and columns,
with filters and Gramps IDs where they'd expect them.

Here is the Gramps desktop app, with Queen Victoria selected:

![The Gramps desktop app: a sidebar of record types, a table of eleven people named Hanover with their IDs, genders, birth and death dates, and a panel of filters on the right](img/modes-gramps.jpg)
*Gramps, on the desktop.*

And here she is in Gramps Connect:

![The People list as a table of names, births and deaths, with a column of eleven unlabeled icons on the left. On the right is Queen Victoria's page: Gramps IDs in brackets, events, citations and many small buttons](img/modes-researcher.jpg)
*Gramps Connect, as everyone used to see it.*

But when you borrow what's familiar, you also take on its baggage. Two threads
on the Gramps forum showed us how much. Neither was about Gramps Connect, but both
described a problem it had inherited.

## "From the 90s"

The first was about a review. Mark Millican had
[ranked 16 genealogy programs](https://gramps.discourse.group/t/genealogy-and-family-tree-software-16-platforms-reviewed-and-ranked-late-2026-update/10337),
and gave the Gramps desktop app full marks for privacy and for cost. For ease
of use, it got 5 out of 15. In the discussion that followed, bryndin, who has
used Gramps for years, was blunter: the design is "from the 90s". A later post
[explained what that meant](https://gramps.discourse.group/t/genealogy-and-family-tree-software-16-platforms-reviewed-and-ranked-late-2026-update/10337/11).
Older programs expect you to know where things are kept and how to get there.
Newer ones let you search, and bring what you need to you.

That was said of Gramps, but it fits the picture above just as well. Rows, columns, headers to
click: it looks like a database.

## Two audiences

The second was
[a thoughtful post by Engelbert Hanzal](https://gramps.discourse.group/t/beyond-the-family-tree-using-gramps-web-as-a-platform-for-narrative-family-history/10432),
who keeps a tree of more than 1,700 people in Gramps Web. A family tree,
Engelbert says, really has two audiences: those who enjoy genealogy, and those
who "are simply curious about their ancestors". The second group is probably much
the larger one. And for them:

> even a well-organised genealogical database can be somewhat intimidating.
> They may not know where to start, what to look for or how to discover some
> of the more interesting material hidden within the database.

One of the suggestions was a simpler experience for visitors that still lets
them reach everything underneath.

Put the two together, and the trouble is plain. We had one screen for two kinds
of people, and we had designed it for only one of them: the genealogist who
already knew Gramps. That screen is still right for them. Everyone else needed
another.

## One tree, two modes

So Gramps Connect now has two modes. This is the same tree, the same search and
the same person as before:

![The People list as cards, each with a portrait, a name, a birth and a death. The sidebar has seven labeled icons. On the right, Queen Victoria's page opens with the sentence "Victoria Hanover is Elizabeth II's second great grandmother" and a chart of the five generations between them](img/modes-viewer.jpg)
*Viewer mode: here's the family.*

### Viewer mode

**Viewer mode** is for people who came to look around and read.

- **Cards in place of rows.** Each person has a card with their photo, name
  and dates. Families show both partners, and stories and articles show their
  first picture.
- **One plain search box.** Type a name, and the cards narrow to match.
- **How you're related, first.** Tell Gramps Connect which person is you, and
  each person's page opens with a sentence and a small chart that connect the
  two of you.
- **Less of everything else.** The sidebar has the few places a visitor would
  go, with their names written under them. Gramps IDs, filters and most of the
  menus are out of the way.

Nothing is locked away. **Show more** at the bottom of a page brings back the
rest of it, and anyone allowed to add photos or fix a date still can.

### Researcher mode

**Researcher mode** is all of Gramps Connect, and it works as it always has.
If you like your table, with your own columns, filters and Gramplets, it's
still there.

If you'd like cards there too, you can have them. In **Preferences → General →
Appearance**, set **Lists** to **Cards**. Events and places get cards as well,
and each event's card names the people it's about.

### Who gets which?

Guests and Members, who can look but not edit, start in Viewer mode. Everyone
else starts in Researcher mode. That's only where you start: anyone can switch
at any time from the menu under their initials, and the choice is remembered.

![The menu under the user's initials, with Viewer mode, and Researcher mode ticked](img/modes-menu.jpg)
*Switch whenever you like.*

The mode only changes what's on the screen. What someone may see or change
still depends on the role you gave them.

## It's faster, too

Researcher mode was already careful about what it asks for. Think of a research
trip to an archive. You don't ask for every box on every person. You ask for the
index, and you copy it down so you won't have to make the trip again.

The table works the same way. It asks only for what's in its columns, such as
names and dates, and leaves the notes, sources and photos until you open
someone's page. You can start work while the rest of the index is still
arriving. Then your browser keeps the copy. When you come back, it checks
whether anything in that list has changed, and if nothing has, it opens your copy
without asking for the list again.

For a researcher, that's a good bargain: one longer first visit, and quick ones
after that. But a cousin who drops in to find one grandmother doesn't need the
whole index. They need a page of it.

That's what cards make possible. In Viewer mode, People and Families ask for just
the start of the list, and for more as you turn the pages. Here is a first visit
to a test tree of 101,518 people, with the server on the same computer:

| | Table: the whole index | Cards: the first pages |
|---|---|---|
| **Requests to the server** | 102 | 1 |
| **Data sent** | 90 MB | 0.7 MB |
| **Time to finish** | 37 seconds | 0.6 seconds |

Most trees are far smaller, and the difference shrinks with them: up to a
thousand people, the whole index was always a single request. It matters most when
a big tree lives on a small server, such as a home server running
[tiny-host](tiny-host.html) or an inexpensive rented one. Think of a dozen
cousins all opening your link for the first time after a family reunion.

## What's next

Viewer mode is new, and I'd like to know how your relatives get on with it. If
they stop at some point and ask you what to do, that's exactly what I want to
hear about.

And it may turn out that researchers like the cards, too. We made them with
visitors in mind, but a face is easier to find than a row, whoever is looking. If
you try them in Researcher mode, tell us whether you stayed or went back to your
table.

My thanks to Mark, bryndin and Engelbert for taking the time to write down
what they saw.

## Try it

- [Take the tour](../tour/viewer-mode/) to see both modes in a few minutes.
- [Download Gramps Connect](https://github.com/dsblank/gramps-connect/releases/latest)
  for Windows, macOS or Linux, open the menu under your initials, and choose
  **Viewer mode**.
- Sharing a tree with your family? Give your visitors a front door as well:
  a [welcome page](https://dsblank.github.io/gramps-connect/docs/stories-and-photos.html#a-welcome-page-for-visitors) with a few words from you and links to the
  best stories.
- In the documentation:
  [Viewer mode and Researcher mode](https://dsblank.github.io/gramps-connect/docs/administration-and-settings.html#viewer-mode-and-researcher-mode)
  and
  [Lists as cards](https://dsblank.github.io/gramps-connect/docs/search-and-filters.html#lists-as-cards).
- Tell us how it went on the
  [Gramps Discourse forum](https://gramps.discourse.group/c/gramps-connect/35).
