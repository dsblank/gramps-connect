---
title: 🌳 Walking the tree
summary: Ancestors, descendants, parents, children, spouses and brothers and sisters are now filter rules in Gramps Connect. They walk the family tree in a fraction of a second, from one person or a thousand.
author: Doug Blank
thumbnail: img/relatives-cousins-rules.jpg
---

In November, a user asked a question in
[issue #51](https://github.com/dsblank/gramps-connect/issues/51): how do
you "walk the tree" in Gramps Connect?

In Gramps on the desktop, they had built a set of custom filters that do
exactly that, one step at a time:

- **Bookmarked people**: the people they're working on.
- **Grandparents of bookmarked people**: their parents' parents.
- **Aunts and uncles of bookmarked people**: the grandparents' children,
  leaving out the bookmarked people's own parents.
- **First cousins of bookmarked people**: the aunts' and uncles'
  children.

Here are two of them, from their issue:

![The user's Gramps desktop filter "Aunts and uncles of bookmarked people", with two rules, "Children of <filter> match" on "Grandparents of bookmarked people" and "Parents of <filter> match" on "Bookmarked people", and the option "Exactly one rule must apply"](img/relatives-user-aunts-uncles.png)

![The user's Gramps desktop filter "First cousins of bookmarked people", with one rule, "Children of <filter> match" on "Aunts and uncles of bookmarked people"](img/relatives-user-first-cousins.png)

Each filter builds on the one before, so one click on "First cousins"
climbs two generations up the tree and comes two back down. It's how a
genealogist thinks about a family, and Gramps Connect couldn't do it. My
first answer in the issue was that walking the tree is expensive, and
didn't fit Gramps Connect's search language. Making it fast took a
while. Now it's here.

## Why not just use Gramps' own filters?

Walking the tree sounds easy to add to Gramps Connect. Gramps already
has filter rules for relatives, and the Gramps Web API server behind
Gramps Connect can run them. Just use Gramps' own filters!

We could have. But it would be painful to use, and unusable as your tree
gets larger, because of how those rules work: most of them check every
person in the tree.

To answer "children of whoever another filter matches", Gramps must
first go through every person in the tree, unpacking each one's full
record and checking it against that other filter. Only then can it look
up the children of the ones that match. Even when the other filter
matches just one person, on a tree of 100,000 people that's 100,000
people unpacked and checked to find four children. Parents and brothers
and sisters work the same way, and so does any rule that starts from
more than one person. Spouses are worse: for every person in the tree,
Gramps fetches their families and their spouses one by one. The user's
chain stacks four of these walks through the whole tree, one on top of
another.

Here's how long the user's chain of Gramps filters takes to find the 15
first cousins of one person in a test tree of 101,518 people. The first
time is in Gramps on the desktop, where the filters run in Python
reading the database directly. The next two are the same Gramps filters
run through the Gramps Web API server, the way Gramps Connect would have
to run them. The last is Gramps Connect's new rules, finding the same 15
cousins:

| Where | What runs | Time |
|---|---|---:|
| Gramps desktop | The user's Gramps filters | 15.7 s |
| Gramps Web API server | The user's Gramps filters, first page of the list | 15.8 s |
| Gramps Web API server | … and again for the second page | 16.3 s |
| Gramps Connect | The new rules | 0.04 s |

Through the server, every page of the list runs the whole chain again,
then fetches the people it found to show them. Even on the desktop,
that's far too long to wait every time you click.

So we took a different approach. The Gramps Web API server gained a few
new functions for Gramps Connect's search language, the Gramps Object
Query Language (GOQL). Instead of checking everyone, they follow the
family links from the people you start with: to parents, to children, to
spouses. They read only the people and families along the way, many at a
time, so finding someone's children means reading a handful of records,
not unpacking 100,000. The people they find then go into one database
query, which does the sorting and paging too. Almost all the work happens
on the server, close to the data, with far fewer trips to the database.

The same holds for each kind of relative on its own. Each line below
finds exactly the same people both ways. The Gramps times are measured
like the desktop, in Python with direct access to the database. The
Gramps Connect times are measured from outside the server, including the
trip there and back.

| Starting from | Finding | Gramps | Gramps Connect |
|---|---|---:|---:|
| 1 person | Ancestors | 0.04 s | 0.04 s |
| 1 person | Descendants, 5 generations | 0.06 s | 0.04 s |
| 1 person | Parents | 3.2 s | 0.04 s |
| 1 person | Children | 3.1 s | 0.04 s |
| 1 person | Spouses | 10.2 s | 0.04 s |
| 1 person | Brothers and sisters | 3.0 s | 0.04 s |
| 1,000 people | Ancestors | 3.2 s | 0.10 s |
| 1,000 people | Parents | 3.1 s | 0.10 s |
| 1,000 people | Children | 3.2 s | 0.12 s |
| 1,000 people | Spouses | 10.3 s | 0.11 s |
| 1,000 people | Brothers and sisters | 3.2 s | 0.11 s |

The first two lines are the exceptions that prove the point. Gramps'
"Ancestors of" and "Descendants of" one person already follow family
links instead of checking everyone, and they're already quick.

None of this is a knock on Gramps. Its "… of another filter" rules were
designed as flexible building blocks, and they are; the user's chain shows
how much you can build with them. They just weren't built for a list
that answers while you click, on a big tree. If you use Gramps on the
desktop, Gramps Connect works with the same Gramps tree, and this is one
more thing it can do for you.

## First cousins, in one filter

With the new functions, the user's four filters become one filter with
two rules. Here are the first cousins of Robert the Magnificent, Duke of
Normandy and father of William the Conqueror, in a test tree of European
royalty.

Select his four grandparents in the People list and choose
**Filter by relatives ▾ → Descendants**:

![Robert's four grandparents selected in the People list: Conan I of Brittany, Ermengarde of Anjou, Richard I of Normandy and Gunnora. The Filter by relatives menu is open, reading "Show the relatives of these 4 people", with Descendants highlighted](img/relatives-cousins-select.jpg)

The Filters dialog opens with "Descendants of" those four people. Set
**Generations** to 2 and **From generation** to 2, which means
"grandchildren, not children". Then add a second rule, **Children of**
Robert's parents, and tick its **NOT**. That leaves out Robert himself
and his brothers and sisters:

![The Filters dialog with two rules joined by AND: Descendants of the four grandparents with Generations 2 and From generation 2 circled, and Children of Richard II of Normandy and Judith with NOT ticked and circled](img/relatives-cousins-rules.jpg)

Press Apply, and the list shows his eight first cousins, from Alain III
of Brittany to Gunhild of Denmark, daughter of his aunt Emma and King
Cnut:

![The People list showing 8 of 4,668 people: Eudes I of Penthièvre, Gilbert Crispin, Gunhild of Denmark, Aubrée of Brionne, three d'Évreux cousins and Alain III of Brittany](img/relatives-cousins-result.jpg)

Save it as a filter and it stays up to date: add another cousin to the
tree and the filter finds them too.

## Filter by relatives

Select one or more people in the People list, and the lower pane has a
**Filter by relatives ▾** menu: **Ancestors**, **Descendants**,
**Parents**, **Children**, **Spouses and partners** and **Brothers and
sisters**. Pick one and the Filters dialog opens with that rule filled
in for the people you selected, highlighted for a moment so you can see
what was added. A rule can start from up to 1,000 people.

The new rule is added to whatever filter you already have, joined with
AND. That makes questions like this one two clicks: which of Queen
Victoria's ancestors are descended from Charlemagne? Filter by
Victoria's ancestors, then add Charlemagne's descendants:

![The Filters dialog with two rules joined by AND: Ancestors of Queen Victoria, and Descendants of Charlemagne](img/relatives-two-rules.jpg)

![The People list showing 524 of 4,668 people, the ones through whom Victoria descends from Charlemagne](img/relatives-result.jpg)

That's 524 people, across every line by which Victoria descends from
him. The shortest runs 33 generations, through the counts of Anjou, the
Plantagenets, the Stuarts and Sophia of Hanover.

To see everyone the two rules find between them instead, switch the
group to **OR**. To leave a branch out, tick **NOT** on its rule, as
with Robert's brothers and sisters above.

## Six rules, a few options

The same six rules are in the Filters dialog under **Relationships**,
where you can start from anyone by searching for them with **Add a
person…**. Each has a few options:

- **Generations** and **From generation**, for ancestors and
  descendants: how far to go, and where to start. "From generation 2"
  skips the parents (or children) and starts at the grandparents (or
  grandchildren).
- **Birth parents only**, for ancestors and parents, to leave out
  adoptive, step and foster parents.
- **With their spouses**, for descendants and children, to add their
  husbands, wives and partners.
- **Include half-brothers and sisters**. Off, Brothers and sisters means
  children of the same parents. On, it adds the children who share just
  one parent. Unlike Gramps' rule, which looks only at a person's first
  family, it looks at every family a person was born or adopted into.
- **Include these people**, to keep the starting people in the result
  too.

## The same chain, from bookmarks

The user's filters start from their bookmarks, so they follow their
work: bookmark someone new, and every step finds that person's relatives.
Gramps Connect's rules can do the same. Here are Robert's first cousins
again, this time starting from a bookmark instead of from people picked
by hand.

Bookmark Robert and filter the People list by **Bookmarked**. **Filter by
relatives ▾** now has a second section, "Relatives of bookmarked people",
which starts from whoever the list shows instead of the person selected:

![The People list filtered by Bookmarked, showing only Robert the Magnificent. The Filter by relatives menu is open with two sections: "Relatives of Duke of Normandy, Robert t…" and "Relatives of bookmarked people:", each with the six choices](img/relatives-chain-bookmarked.jpg)

Pick **Ancestors** there and set **Generations** and **From generation**
to 2. The list shows his four grandparents. The new rule replaces the
Bookmarked one instead of adding to it, and the menu's second section now
starts from the grandparents: "Relatives of ancestors of bookmarked
people".

![The People list showing Robert's four grandparents, filtered by "Ancestors of bookmarked people, 2 generations, from generation 2". The Filter by relatives menu's second section reads "Relatives of ancestors of bookmarked pe…"](img/relatives-chain-grandparents.jpg)

Pick **Descendants** there, again with 2 and 2, for the grandparents'
grandchildren. That includes Robert and his brothers and sisters, so add
a **Brothers and sisters of** rule, choose **Bookmarked people** in its
**Add a person…** box, and tick **Include these people** and **NOT**:

![The Filters dialog with two rules joined by AND: Descendants of a chip reading "Ancestors of bookmarked people, 2 generations, from generation 2", with Generations 2 and From generation 2; and Brothers and sisters of a "Bookmarked people" chip, with Include these people and NOT ticked](img/relatives-chain-rules.jpg)

Press Apply, and there are the same eight cousins:

![The People list showing 8 of 4,668 people: Eudes I of Penthièvre, Gilbert Crispin, Gunhild of Denmark, Aubrée of Brionne, three d'Évreux cousins and Alain III of Brittany](img/relatives-chain-result.jpg)

What's different is what the filter remembers. The first version names
Robert's grandparents. This one says "the grandparents of whoever is
bookmarked", kept inside the Descendants rule, and the server works the
whole chain out in a single search each time. Save it, bookmark someone
else instead, and it finds their first cousins.

## For GOQL writers

If you write GOQL searches, the functions are yours too. Robert's first
cousins look like this:

```python
handle in descendants(gramps_id=['I0344', 'I0345', 'I0443', 'I0444'], generations=2, min_generations=2)
  and not handle in descendants(gramps_id=['I0669', 'I0670'], generations=1)
```

And the others:

```python
handle in ancestors(gramps_id='I3011')
handle in descendants(gramps_id=['I3024', 'I3042'], generations=2, with_spouses=True)
handle in spouses_of(gramps_id='I3011')
handle in siblings_of(gramps_id='I3024', half=True)
```

Tab completion knows all of them and their options.

## Going further, in a Gramplet

Filters answer "who": who are this person's cousins, who descends from
both of these people. Some questions need more than a list. Which of my
ancestors do I descend from more than once, and by how many lines? That
takes counting along every path through the tree, and no filter does
that, in Gramps or in Gramps Connect.

For questions like this there are Gramplets: small Python programs that
run inside Gramps Connect, in your browser. A Gramplet can use the same
new functions in its searches, so the server still does the walking,
and then do whatever it likes with what comes back. Here's a whole
Gramplet that answers the question for whoever is selected:

```python
# Ancestors you descend from more than once.
from collections import defaultdict

me = get_selected()
tree = f"ancestors(handle='{me.handle}')"

# Two lookups. The server walks the tree for both.
ancestors = people(f"handle in {tree}", limit=None)
links = families(
    f"father_handle in {tree} or mother_handle in {tree}",
    what=["father_handle", "mother_handle", "child_ref_list"],
    limit=None,
)

# Each ancestor's children on the way down to me.
everyone = {person.handle for person in ancestors} | {me.handle}
children = defaultdict(set)
for family in links:
    for parent in (family.father_handle, family.mother_handle):
        if parent in everyone:
            kids = {child.ref for child in family.child_ref_list}
            children[parent] |= kids & everyone

# For each ancestor: how many lines lead down to me, and how many
# generations back the nearest of them is.
lines, generation = {me.handle: 1}, {me.handle: 0}
def walk(handle):
    if handle not in lines:
        below = [walk(child) for child in children[handle]]
        lines[handle] = sum(n for n, g in below)
        generation[handle] = 1 + min(g for n, g in below)
    return lines[handle], generation[handle]

repeated = [p for p in ancestors if walk(p.handle)[0] > 1]
repeated.sort(key=lambda p: (generation[p.handle], -lines[p.handle]))
print(f"{len(repeated):,} of {len(ancestors):,} ancestors"
      " appear more than once.")
set_column_titles("Ancestor", "Generations back", "Lines of descent")
for person in repeated[:50]:
    row(person, generation[person.handle], lines[person.handle])
```

Two searches fetch everything it needs: Victoria's 3,235 ancestors, and
the families they were parents in. The rest is ordinary Python, on data
already in the browser. It finishes in a few seconds:

![The "Ancestors more than once" Gramplet open beside Queen Victoria's record, saying 2,707 of 3,235 ancestors appear more than once. The top row, circled, is Margaret Tudor, 11 generations back, with 2 lines of descent; below her are Christian I of Denmark, Henry VII, Elizabeth of York and others](img/relatives-gramplet-result.jpg)

The nearest ancestor Victoria descends from twice is Margaret Tudor,
11 generations back. Mary, Queen of Scots, was Margaret's granddaughter
through her first marriage, and Mary's husband, Lord Darnley, was her
grandson through her second. Their son James I, and everyone after him,
descends from Margaret twice.

Anyone on the tree can run a Gramplet, and the tree's Owner can write
one, in the app, without installing anything. See [Writing
Gramplets](https://github.com/dsblank/gramps-connect/wiki/Writing-Gramplets)
for how.

## What isn't solved yet

- **Starting from any filter.** A rule can start from your bookmarks,
  the home person or another relationship rule, as in the user's chain
  above, but not from just any filter, such as "everyone born in Paris".
  A live "relatives of whoever this filter matches" would rerun the whole
  inner filter for every page of the list. Selecting the people, as with
  Robert's grandparents, covers that, up to 1,000 people.
- **Guests on big trees.** A guest's searches go through a slower path
  on the server, which hides private people and private details. On the
  100,000-person tree, any GOQL search takes a guest about four seconds,
  and these rules are no exception. For a guest, the walk also stops at
  a private person: no ancestors are found through a private parent.
- **A limit of 10,000.** One filter can find up to 10,000 people through
  these rules. Past that, it says so and suggests fewer generations or
  fewer people.

## Try it

- [Download Gramps Connect](https://github.com/dsblank/gramps-connect/releases/latest)
  for Windows, macOS or Linux, select someone in the People list, and
  use **Filter by relatives**.
- In the documentation,
  [Filtering by relatives](https://github.com/dsblank/gramps-connect/wiki/Search-and-Filters#filtering-by-relatives)
  covers each rule and option.
- Thanks to the user whose question started this. Questions
  and ideas are welcome on
  [GitHub](https://github.com/dsblank/gramps-connect/issues) or the
  [Gramps Discourse forum](https://gramps.discourse.group/c/gramps-connect/35).
