---
title: Folders for your photos and documents
summary: Gramps Connect now shows your tree's photos and documents in folders, like a file manager. The folders are kept in the family tree itself, so they work on any Gramps Web API server and everyone sharing the tree sees the same ones.
author: Doug Blank
---

Most of us keep our family photos and scans in folders: one for each
family line, one for census pages, one for the box of letters from Aunt
Ruth. Gramps on your own computer follows those folders, because a
photo's record points to the file wherever it sits on your disk.

On a shared tree on a Gramps Web API server, those folders were hard
to see and impossible to change. Now Gramps Connect can show your
photos and documents in folders, the way a file manager does, with a
small picture of each file. The list with columns is still there, one
click away.

![The Media list showing folders: a folder tree on the left with Places (Denmark, England, Germany, Scotland) and Portraits (Bowes-Lyon, Cavendish-Bentinck, Hanover, Stanhope), the England folder's photos in the middle, and the folder's details on the right](img/media-folders.jpg)
*Photos from the Royal Family test tree, sorted into places and portraits.*

## Why a server tree couldn't be organized

When you add a photo to a tree on a Gramps Web API server, the server
doesn't keep the file's name or put it in a folder. It saves the file
in its main media folder, named with a long code worked out from the
file's contents, something like `3f9a2c71e0….jpg`. That's a sensible
choice for a server: two different files can never end up with the same
name, and the same file added twice is easy to spot.

Trees that came from Gramps on your computer are different: their
files keep the folders they had there. But nothing on the server can
make a new folder or move a file into one, so a tree stays organized the
way it arrived, and everything added since piles up in one heap. Until
now, Gramps Connect also showed every file in one long list, folders or
not.

## Virtual folders

Gramps Connect gets around this with **virtual folders**. The files stay
exactly where the server put them. What changes is a small label on each
photo's record in the tree, saying which folder it belongs in, such as
*Photos/Carter family*. Gramps Connect reads those labels and shows you
folders.

Think of a library. The books sit on whatever shelf has room, but the
catalogue lets you browse by subject. Virtual folders are the catalogue:
moving a photo to another folder changes the catalogue card, not the
shelf.

That has a few good consequences:

- **Everyone sees the same folders.** The labels are part of the family
  tree, so everyone working on it sees the same arrangement, on any
  computer, phone or tablet.
- **Nothing breaks.** A photo in a folder is still attached to the same
  people, places and events. Its file isn't touched, so nothing can go
  missing because it was moved.
- **It works on any server.** Virtual folders don't need anything new
  from the server, so they work with the Gramps Web API server you
  already have.
- **Gramps can see them too.** The label is an ordinary attribute called
  **Folder** on the media record, so if you open the tree in Gramps on
  your computer, it's there in the media editor's attributes.

Trees that came from Gramps with real folders need no setup: a photo
without a Folder label shows up in the folder its file is actually in.
Plain uploads with no folder start at the top, in **Media**.

## Browsing your photos

The switch at the top right of the Media list changes between the usual
list with columns and folders. In folders, the folder tree is on the
left and the open folder's photos and documents are in the middle as
pictures. Gramps Connect remembers which way you left it, and which
folders you had open.

Opening a folder shows, on the right, how many files are in it and in
the folders inside it, and what kinds of files they are. Clicking a
photo shows that photo there instead. Going to a photo from somewhere
else, such as a person's gallery, opens the folder it's in.

Searching the list looks in the open folder and the folders inside it,
so open **Media** at the top to search everywhere.

## Tidying up

To move photos, drag them onto a folder, or select some and choose
**Move to folder…**, which also works on a phone or tablet. Ctrl+A (Cmd+A
on a Mac) selects everything in the folder. **New folder**, **Rename
folder…** and **Remove folder…** do what they say. Removing a folder
never deletes a photo: whatever was in it moves up one level.

![Five selected portraits and the Move 5 files dialog, with Portraits chosen as the folder and Windsor typed as a new folder inside it](img/media-folders-move.jpg)
*Move to folder… can also make a new folder as it moves the files.*

Every move, rename or removal is saved as one change, however many
photos it involved, and a notice appears with **Undo**. So if you drag
three hundred photos into the wrong folder, one click puts them all back.
Moving needs Editor rights; everyone else can browse.

![The new Windsor folder under Portraits in the folder tree, and a notice at the bottom right saying Moved 5 files to Portraits / Windsor, with an Undo link](img/media-folders-undo.jpg)
*The new Windsor folder, and the notice with Undo.*

## Adding photos

While a folder is open, new photos go into it, whether you use **Add
media** or drag files onto the window from your computer. And every
upload now keeps its own name, such as *grandma 1923.jpg*, even though
the server stores it under its code. Downloading the photo later gives
it back that name.

## Checking your media

Finally, **Tools → Check Media Files…** does for a shared tree what
Gramps' Media Verify tool does on your computer. It lists photos whose
file can't be found on the server (with a way to upload it again),
photos still pointing to a location on someone's computer such as
*C:\Users\…*, and the same file added twice (with a way to merge them).
Fixes that change many records at once come with **Undo** as well.

![The Check Media Files dialog: no missing files, no full computer locations, and 16 records that are the same file added twice, each pair with a Compare and merge button](img/media-folders-check.jpg)

## Try it

- [Download Gramps Connect](https://github.com/dsblank/gramps-connect/releases/latest)
  for Windows, macOS or Linux.
- The [Stories and Photos](https://github.com/dsblank/gramps-connect/wiki/Stories-and-Photos)
  page in the documentation covers folders in more detail.
- Folders started as a request on
  [GitHub](https://github.com/dsblank/gramps-connect/issues/86). Questions
  and ideas are welcome there, or on the
  [Gramps Discourse forum](https://gramps.discourse.group/c/gramps-connect/35).
