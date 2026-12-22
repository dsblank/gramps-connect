# Gramps Connect

A faster, real-time-collaborative web frontend for
[Gramps](https://gramps-project.org/), the free genealogy software.

<p>
  <a href="https://dsblank.github.io/gramps-connect/tour/"><img alt="Watch the tour" src="https://img.shields.io/badge/%E2%96%B6%20Watch%20the%20tour-1c6fd1?style=for-the-badge"></a>
  <a href="https://dsblank.github.io/gramps-connect/docs/installing.html"><img alt="Download" src="https://img.shields.io/badge/Download-2b8a3e?style=for-the-badge"></a>
  <a href="https://dsblank.github.io/gramps-connect/"><img alt="Home page" src="https://img.shields.io/badge/Home%20page-495057?style=for-the-badge"></a>
  <a href="https://dsblank.github.io/gramps-connect/blog/"><img alt="Blog" src="https://img.shields.io/badge/Blog-495057?style=for-the-badge"></a>
</p>
<p>
  <a href="https://github.com/sponsors/dsblank"><img alt="Sponsor on GitHub" src="https://img.shields.io/badge/Sponsor-db61a2?style=for-the-badge&logo=githubsponsors&logoColor=white"></a>
  <a href="https://ko-fi.com/dsblank"><img alt="Support on Ko-fi" src="https://img.shields.io/badge/Ko--fi-FF5E5B?style=for-the-badge&logo=ko-fi&logoColor=white"></a>
</p>

## Overview

[Gramps](https://gramps-project.org/) is free, open-source genealogy
software for building and researching your family tree. Gramps Connect is
a web frontend for it, talking to the same
[gramps-web-api](https://github.com/gramps-project/gramps-web-api) server
as [Gramps Web](https://github.com/gramps-project/gramps-web), and built
around two ideas:

- **Instant browsing, even on a huge family tree.** Gramps Connect keeps
  a local copy of the parts of your tree you're looking at, right in your
  browser, so browsing, sorting and filtering tens of thousands of people
  feel instant.
- **Watching each other work, live.** When several relatives edit the
  same tree, you see their changes appear as they make them, without
  refreshing the page.

To see it in action, watch the narrated
[ten-minute tour](https://dsblank.github.io/gramps-connect/tour/overview/), or the
[Getting started tour](https://dsblank.github.io/gramps-connect/tour/getting-started/)
for your first ten minutes with the desktop app. All the tours are listed
on the [tours page](https://dsblank.github.io/gramps-connect/tour/). News
about releases is posted on the
[blog](https://dsblank.github.io/gramps-connect/blog/)
([feed](https://dsblank.github.io/gramps-connect/blog/feed.xml)).

<img width="1489" height="704" alt="image" src="https://github.com/user-attachments/assets/1183bb72-520f-44fb-ace7-d88c84724697" />

## Getting it

- **On your own computer:** download **gramps-connect-desktop** for
  Windows, macOS or Linux from the
  [latest release](https://github.com/dsblank/gramps-connect/releases/latest).
  It's a single app with everything included, for one person on one
  machine. See [Installing](https://dsblank.github.io/gramps-connect/docs/installing.html)
  for each platform, configuration and troubleshooting.
- **On a home server, NAS or Raspberry Pi:** the **tiny-host** image runs
  everything in one container, and installs from a community app store
  on [Umbrel](https://github.com/dsblank/gramps-connect-umbrel). See
  [tiny-host](https://dsblank.github.io/gramps-connect/docs/deploying.html#one-container-for-a-small-server-tiny-host).
- **On a hosted server for your family:** the full Docker stack, with
  Postgres and HTTPS. See
  [Deploying](https://dsblank.github.io/gramps-connect/docs/deploying.html).

Common questions, such as how the desktop app differs from a server or
whether it sends your data anywhere, are answered in the
[FAQ](https://dsblank.github.io/gramps-connect/docs/faq.html).

## Documentation

The **[documentation](https://dsblank.github.io/gramps-connect/docs/)** is
kept up to date as features change, and can be searched. It's written in the
[project wiki](https://github.com/dsblank/gramps-connect/wiki). Good places to
start:

- [Overview](https://dsblank.github.io/gramps-connect/docs/overview.html): a
  tour of what it can do
- [Search and Filters](https://dsblank.github.io/gramps-connect/docs/search-and-filters.html)
  and [GOQL](https://dsblank.github.io/gramps-connect/docs/goql.html), the
  search-box query language
- [Working Together](https://dsblank.github.io/gramps-connect/docs/working-together.html)
  and [Messaging](https://dsblank.github.io/gramps-connect/docs/messaging.html)
- [Data Model and Editing](https://dsblank.github.io/gramps-connect/docs/data-model-and-editing.html)
- [Charts](https://dsblank.github.io/gramps-connect/docs/charts.html),
  [Maps](https://dsblank.github.io/gramps-connect/docs/maps.html) and
  [Stories and Photos](https://dsblank.github.io/gramps-connect/docs/stories-and-photos.html)
- [Gramplets](https://dsblank.github.io/gramps-connect/docs/gramplets.html)
- [Administration and Settings](https://dsblank.github.io/gramps-connect/docs/administration-and-settings.html)
- [Roadmap](https://dsblank.github.io/gramps-connect/docs/roadmap.html)

## For developers

```sh
git clone --recurse-submodules https://github.com/dsblank/gramps-connect.git
npm install
cp app/.env.example app/.env.local   # points at a running gramps-web-api
npm run dev -w app
```

`app/` needs a running gramps-web-api backend. See
[Development](https://dsblank.github.io/gramps-connect/docs/development.html)
for the dev fixtures, the Python environment they need, tests and
translations, and
[Architecture](https://dsblank.github.io/gramps-connect/docs/architecture.html)
for how the local cache, live sync and the repository fit together.

## Contributing

Discussion happens on the
[Gramps Discourse forum](https://gramps.discourse.group/c/gramps-connect/35);
issues and pull requests against this repo are welcome.

## Supporting Gramps Connect

Gramps Connect is free and open source. If it's useful to you, you can
support its development through
[GitHub Sponsors](https://github.com/sponsors/dsblank), monthly or once,
or with a gift on [Ko-fi](https://ko-fi.com/dsblank), which needs no
account.

## License

AGPL-3.0-or-later, matching `gramps-web-api` and `gramps-web`. See
[LICENSE](LICENSE). `packages/gramps-date` translates GPL-2.0-or-later
Gramps core code into this project's AGPL-3.0-or-later codebase; see
its own README for how those two licenses combine.
