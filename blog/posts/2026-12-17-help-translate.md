---
title: 🌍 Help translate Gramps Connect
summary: See a word that reads wrong in your language? Turn on Help translate, click it, and suggest a better one, right in Gramps Connect. Use it for yourself, and please share it.
author: Doug Blank
thumbnail: img/help-translate-panel.jpg
---

Gramps Connect can be used in many languages, but a few words in any of
them are bound to read wrong, or still be in English.

The words in Gramps Connect come from several places. Gramps has its own
translations, which Gramps Connect borrows for everything that is also in
Gramps: "Birth", "Cancel", "Repository". The Gramps Web project has some
more. The rest is text that only exists in Gramps Connect. From the
screen, you couldn't tell which was which, or what the English original
was, let alone where to fix it. Without a better way, helping translate an
app this size would be very, very difficult.

So now you can fix a word right where you see it.

## Translate mode

Here's the idea. You use Gramps Connect the way you always do, on your own
tree, in your own language. When you notice a word that reads wrong, you
put the app into **translate mode**. It's the same screen and the same
words, but a click on any text no longer does what it normally does.
Instead, it asks: how would you say this? You type a better wording, and
the page changes in front of you. Then you turn translate mode off and
carry on.

![The translate panel opened on a heading, with red circles around the English original "Recently visited", the badge saying where the current translation comes from, and the box labeled "Dein Vorschlag" holding the current wording](img/help-translate-panel.jpg)

In translate mode, clicking a text opens a small panel. It shows:

- **The English original**, so you know what the app was trying to say.
- **Where the current translation comes from**: the app's own, Gramps',
  Gramps Web's, one you wrote yourself, or "not translated yet".
- **A box for your wording.** **Save** uses it right away, so you see it
  in place, on the page behind the panel.

Because clicks are caught while translate mode is on, a button that opens
a menu could mean "translate this button" or "open it", so its panel has
an **Open its menu** button; the menu opens, and you can click the words
inside it.

Some words come from Gramps itself. The panel says so, and links to Gramps'
own translations, where a fix helps everyone. You can still suggest a
different wording for Gramps Connect.

## Turning it on

Open **Settings → General → Language** and turn on **Help translate**.
That adds a small **Translate** switch to the status bar at the bottom of
the window, on every screen. Switch it on to enter translate mode, and off
to go back to using the app as usual. If you never turn on **Help
translate**, you'll never see the switch.

![The status bar at the bottom of the window, with a red circle around the Translate switch, turned on, next to the live sync badge](img/help-translate-switch.jpg)

## For yourself

You don't have to share anything. Once you save a wording, Gramps Connect
uses it every time you open it in that browser, and nothing is added to
your tree. Under **Language**, a table lists every suggestion: the English
text, the translation it replaces, your wording, and the screen you were
on. Each has its own **Reset**.

![The Language settings with red circles around the Help translate switch, the "Meine Vorschläge kopieren" button, and a table with the columns Englisch, Bisherige Übersetzung, Dein Vorschlag and Gesehen auf, holding one suggestion, "Recently visited" changed from "Zuletzt besucht" to "Kürzlich besucht"](img/help-translate-suggestions.jpg)

When a new version comes out, Gramps Connect tidies the list for you. A
suggestion that the official translation now says exactly is removed,
because it was taken in. If the official wording changed since you saved
yours, or the English text was reworded, the suggestion stays with a note,
and you decide whether to keep it.

## Please share them

It would be very helpful if you shared your suggestions, for two reasons.

- **Everyone else gets them too.** A better word helps everyone who uses
  that language, not just you.
- **Otherwise they can be lost.** Your suggestions are kept in your
  browser's own temporary storage. Clearing your browsing data, using a
  different browser or computer, or reinstalling the desktop app starts
  you over with none of them.

To share them, press **Copy my suggestions**, and paste the text into an
[issue on GitHub](https://github.com/dsblank/gramps-connect/issues) or a
post on the [forum](https://gramps.discourse.group/c/gramps-connect/35).

A small script checks each suggestion before anyone looks at it: the
English text still exists, the `{placeholders}` match, and it isn't one of
Gramps' own words. It shows the changes next to the wording they replace.
If two people suggest different wording for the same text, it lists them
side by side instead of picking one.

A script can't tell whether a suggestion reads well, though, so a person
who speaks the language still decides. If you'd like to be that person for
your language, please say so.

## Try it

- [Download Gramps Connect](https://github.com/dsblank/gramps-connect/releases/latest)
  for Windows, macOS or Linux, choose your language under
  **Settings → General → Language**, and turn on **Help translate**.
- In the documentation,
  [Helping with a translation](https://github.com/dsblank/gramps-connect/wiki/Administration-and-Settings#helping-with-a-translation)
  covers each step, and the Development page covers what happens to
  suggestions after you send them.
- Thanks to everyone who has offered to help with translations. Questions
  and ideas are welcome on
  [GitHub](https://github.com/dsblank/gramps-connect/issues) or the
  [Gramps Discourse forum](https://gramps.discourse.group/c/gramps-connect/35).
