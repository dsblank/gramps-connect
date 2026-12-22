#!/usr/bin/env python3
"""Build the Gramps Connect blog (served on GitHub Pages at /blog/).

Posts are Markdown files in blog/posts/, named YYYY-MM-DD-slug.md, each
starting with a small header:

    ---
    title: Welcome to the blog
    summary: One sentence shown on the blog's front page and in the feed.
    author: Doug Blank
    ---

    The post itself, in Markdown. Put images in blog/img/ and use them as

        ![What the picture shows](img/name.jpg)
        *An optional caption, in italics on the line right after.*

    Keep screenshots around 1500 px wide, saved as JPEG.

    The post's first image is also its thumbnail: shown beside it on the
    blog's front page, named in the feed (media:thumbnail) and used as the
    preview picture when someone shares a link to the post (og:image). To
    pick a different one, add "thumbnail: img/other.jpg" to the header;
    "thumbnail: none" leaves the post without one.

    Every post gets the same "Support Gramps Connect" box (SUPPORT_HTML
    below), so posts don't need to repeat it. It goes just above a post's
    closing "## Try it" section, which stays the very end of the post, or
    at the end of a post without one.

    Posts are listed newest first. Posts with the same date are listed in
    the order they were first committed, newest first; one not committed
    yet counts as the newest.

Running

    python scripts/build-blog.py

writes blog/index.html, one blog/<slug>.html per post, and blog/feed.xml
(an Atom feed), plus sitemap.xml at the top of the site, which lists the home
page, the tours page and the blog for search engines (the documentation has its
own, docs/sitemap.xml). blog/feed.xsl is hand-written, not generated: it makes
feed.xml readable when opened in a browser. Commit the .md and the generated files together; GitHub
Pages serves them as they are, with no build step of its own. A post whose
header has "draft: true" is skipped.

Code blocks are colored when the page is built, by Pygments through
Markdown's codehilite extension, for blocks that name a language
(```python, ```json, ```sh). GOQL is written in Python's syntax, so mark
GOQL blocks ```python. A block without a language stays plain.

Needs the "markdown" and "pygments" packages (pip install markdown pygments).
"""

import datetime
import html
import pathlib
import re
import subprocess
import sys
import urllib.parse

import markdown

ROOT = pathlib.Path(__file__).resolve().parent.parent
BLOG = ROOT / "blog"
POSTS = BLOG / "posts"
SITE = "https://dsblank.github.io/gramps-connect/"
BLOG_URL = SITE + "blog/"

FIRST_IMG_RE = re.compile(r'<img [^>]*?src="([^"]+)"')

NAME_RE = re.compile(r"^(\d{4}-\d{2}-\d{2})-([a-z0-9-]+)\.md$")


# A paragraph holding just an image, optionally followed by an italic line,
# becomes a <figure> with that line as its caption.
FIGURE_RE = re.compile(r"<p>(<img [^>]*>)\s*(?:<em>(.*?)</em>)?</p>", re.S)


def figure(m):
    caption = f"<figcaption>{m.group(2)}</figcaption>" if m.group(2) else ""
    return f"<figure>{m.group(1)}{caption}</figure>"


def read_post(path):
    m = NAME_RE.match(path.name)
    if not m:
        sys.exit(f"{path.name}: post files must be named YYYY-MM-DD-slug.md")
    date, slug = m.groups()
    text = path.read_text(encoding="utf-8")
    meta = {}
    if text.startswith("---\n"):
        header, _, text = text[4:].partition("\n---\n")
        for line in header.splitlines():
            if ":" in line:
                key, _, value = line.partition(":")
                meta[key.strip().lower()] = value.strip()
    if "title" not in meta:
        sys.exit(f"{path.name}: missing 'title:' in the header")
    body = markdown.markdown(
        text,
        extensions=["extra", "sane_lists", "smarty", "codehilite"],
        # Unlabeled blocks stay plain rather than Pygments guessing a language.
        extension_configs={"codehilite": {"guess_lang": False}},
    )
    body = FIGURE_RE.sub(figure, body)
    thumbnail = meta.get("thumbnail", "")
    if thumbnail.lower() == "none":
        thumbnail = ""
    elif not thumbnail:
        m = FIRST_IMG_RE.search(body)
        thumbnail = html.unescape(m.group(1)) if m else ""
    return {
        "date": date,
        "slug": slug,
        "title": meta["title"],
        "summary": meta.get("summary", ""),
        "author": meta.get("author", ""),
        "draft": meta.get("draft", "").lower() in ("true", "yes", "1"),
        "html": body,
        # As written in the post (img/x.jpg); see thumbnail_url() for the
        # full address that feeds and link previews need.
        "thumbnail": thumbnail,
    }


def nice_date(date):
    d = datetime.date.fromisoformat(date)
    return f"{d.strftime('%B')} {d.day}, {d.year}"


STYLE = """
  /* Page colors and fonts come from the app's design tokens
     (app/src/design/tokens.css, linked above), so this page matches the
     app; the names below are just this page's shorthand for them. */
  :root {
    --bg: var(--gc-surface); --bg-alt: var(--gc-surface-alt); --fg: var(--gc-text);
    --muted: var(--gc-text-muted); --border: var(--gc-border);
    --accent: var(--gc-link); --accent-bg: var(--gc-accent); --accent-fg: var(--gc-on-accent);
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; background: var(--bg); color: var(--fg);
    font: 16px/1.65 var(--gc-font-body);
  }
  a { color: var(--accent); }
  .wrap { max-width: 720px; margin: 0 auto; padding: 0 16px; }
  nav { display: flex; align-items: center; gap: 16px; padding: 20px 0;
        border-bottom: 1px solid var(--border); flex-wrap: wrap; }
  nav .home { display: flex; align-items: center; gap: 8px; font-weight: 700;
              color: var(--fg); text-decoration: none; margin-right: auto; }
  nav .home img { width: 28px; height: 28px; }
  nav a { text-decoration: none; }
  h1 { font-size: 2rem; line-height: 1.25; margin: 40px 0 8px; }
  .meta { color: var(--muted); font-size: 0.95rem; margin: 0 0 32px; }
  .post-list { list-style: none; padding: 0; margin: 0 0 48px; }
  .post-list li { padding: 24px 0; border-bottom: 1px solid var(--border);
                  display: flex; gap: 20px; align-items: flex-start; }
  .post-list .text { flex: 1; min-width: 0; }
  .post-list .thumb { flex: none; width: 168px; aspect-ratio: 4 / 3;
                      border: 1px solid var(--border); border-radius: 8px;
                      overflow: hidden; background: var(--bg-alt); }
  .post-list .thumb img { display: block; width: 100%; height: 100%;
                          object-fit: cover; object-position: top left; }
  @media (max-width: 560px) {
    .post-list li { flex-direction: column-reverse; gap: 12px; }
    .post-list .thumb { width: 100%; aspect-ratio: 2 / 1; }
  }
  .post-list h2 { font-size: 1.35rem; margin: 0 0 4px; }
  .post-list h2 a { color: var(--fg); text-decoration: none; }
  .post-list h2 a:hover { color: var(--accent); }
  .post-list p { margin: 6px 0 0; }
  .post-list .meta { margin: 0; }
  article { margin-bottom: 48px; }
  article h2 { font-size: 1.4rem; margin: 36px 0 8px; }
  article h3 { font-size: 1.15rem; margin: 28px 0 8px; }
  article img { max-width: 100%; height: auto; border: 1px solid var(--border);
                border-radius: 8px; }
  article figure { margin: 24px 0; }
  article figure img { display: block; }
  article figcaption { margin-top: 6px; color: var(--muted); font-size: 0.92rem;
                       text-align: center; }
  article pre { position: relative; background: var(--bg-alt);
                border: 1px solid var(--border); border-radius: 6px;
                padding: 12px 44px 12px 16px; white-space: pre-wrap;
                overflow-wrap: anywhere; }
  article pre .copy { position: absolute; top: 6px; right: 6px;
                      display: flex; padding: 5px; border-radius: 5px;
                      border: 1px solid var(--border); background: var(--bg);
                      color: var(--muted); cursor: pointer; opacity: 0.7; }
  article pre:hover .copy, article pre .copy:focus-visible { opacity: 1; }
  article pre .copy:hover { color: var(--fg); }
  article pre .copy.done { color: var(--accent); opacity: 1; }
  article pre .copy svg { width: 16px; height: 16px; }
  article code { font-size: 0.92em; }
  /* Code colors (Pygments classes from codehilite), from the app's chart
     colors so they follow its light and dark themes. */
  .codehilite .c, .codehilite .c1, .codehilite .cm, .codehilite .ch
    { color: var(--muted); font-style: italic; }
  .codehilite .k, .codehilite .kc, .codehilite .kd, .codehilite .kn,
  .codehilite .ow { color: var(--gc-series-7); }
  .codehilite .s, .codehilite .s1, .codehilite .s2, .codehilite .sa,
  .codehilite .se, .codehilite .si, .codehilite .sd { color: var(--gc-series-6); }
  .codehilite .m, .codehilite .mi, .codehilite .mf { color: var(--gc-series-2); }
  .codehilite .nb, .codehilite .bp, .codehilite .nf, .codehilite .fm
    { color: var(--gc-series-1); }
  .codehilite .nt { color: var(--gc-series-1); }
  article table { border-collapse: collapse; margin: 16px 0; }
  article th, article td { padding: 5px 14px 5px 0;
                           border-bottom: 1px solid var(--border); }
  article th { text-align: left; }
  article th:last-child, article td:last-child { padding-right: 0; }
  article blockquote { margin: 16px 0; padding: 0 16px; color: var(--muted);
                       border-left: 3px solid var(--border); }
  article img.zoomable { cursor: zoom-in; }
  /* Sized by the picture alone: the caption wraps to the picture's width
     (width 0, min-width 100%) and the picture leaves room for it, so the
     window never needs a scrollbar, whatever the browser's fonts. */
  dialog.lightbox { padding: 0; border: 0; background: transparent;
                    max-width: 100vw; max-height: 100vh; overflow: hidden; }
  dialog.lightbox::backdrop { background: rgba(0, 0, 0, 0.85); }
  dialog.lightbox img { display: block; max-width: 96vw;
                        max-height: calc(96vh - 4.5em);
                        width: auto; height: auto; cursor: zoom-out;
                        border-radius: 6px; }
  dialog.lightbox p { margin: 8px 0 0; width: 0; min-width: 100%;
                      color: #e6e8eb; font-size: 0.92rem; text-align: center; }
  .support { margin: 40px 0 0; padding: 16px 20px; border: 1px solid var(--border);
             border-radius: 8px; background: var(--bg-alt); }
  .support p { margin: 0 0 12px; }
  .support p:last-child { margin-bottom: 0; }
  .support .buttons { display: flex; flex-wrap: wrap; gap: 10px; }
  .support .buttons a { display: inline-block; padding: 7px 14px; border-radius: 6px;
                        color: #fff; font-weight: 600; text-decoration: none; }
  .support .buttons a:hover { filter: brightness(1.08); }
  .support .ko-fi { background: #c0392b; }
  .support .sponsors { background: #b5397f; }
  .back { margin: 0 0 48px; }
  footer { padding: 32px 0 48px; border-top: 1px solid var(--border);
           color: var(--muted); font-size: 0.9rem; text-align: center; }
"""


# Clicking a post's picture shows it full size; clicking again or Esc closes
# it. Only pictures shown smaller than they really are get this. Each code
# block gets a Copy button in its corner.
PAGE_JS = """
(function () {
  var box = document.createElement("dialog");
  box.className = "lightbox";
  box.innerHTML = "<img alt=''><p></p>";
  document.body.appendChild(box);
  var big = box.querySelector("img"), caption = box.querySelector("p");
  box.addEventListener("click", function () { box.close(); });
  function setup(img) {
    if (img.naturalWidth <= img.clientWidth + 1) return;
    img.classList.add("zoomable");
    img.addEventListener("click", function () {
      if (!img.classList.contains("zoomable")) return;
      big.src = img.currentSrc || img.src;
      big.alt = img.alt;
      var fig = img.closest("figure");
      var cap = fig && fig.querySelector("figcaption");
      caption.textContent = cap ? cap.textContent : "";
      caption.hidden = !cap;
      box.showModal();
    });
  }
  document.querySelectorAll("article img").forEach(function (img) {
    if (img.complete) setup(img);
    else img.addEventListener("load", function () { setup(img); });
  });

  var svg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
    'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
  var COPY = svg + '<rect x="9" y="9" width="12" height="12" rx="2"/>' +
    '<path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
  var DONE = svg + '<path d="M20 6 9 17l-5-5"/></svg>';
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext)
      return navigator.clipboard.writeText(text);
    var area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    var ok = document.execCommand("copy");
    area.remove();
    return ok ? Promise.resolve() : Promise.reject();
  }
  document.querySelectorAll("article pre").forEach(function (pre) {
    var button = document.createElement("button");
    button.type = "button";
    button.className = "copy";
    button.title = "Copy";
    button.setAttribute("aria-label", "Copy");
    button.innerHTML = COPY;
    button.addEventListener("click", function () {
      var code = pre.querySelector("code") || pre;
      copyText(code.textContent).then(function () {
        button.innerHTML = DONE;
        button.classList.add("done");
        button.title = "Copied";
        setTimeout(function () {
          button.innerHTML = COPY;
          button.classList.remove("done");
          button.title = "Copy";
        }, 1500);
      });
    });
    pre.appendChild(button);
  });
})();
"""


def social_tags(title, description, url, image, kind):
    """Open Graph tags: the title, text and picture that Discourse, Mastodon,
    Slack, Facebook and others show when someone pastes a link."""
    tags = [
        ("og:site_name", "Gramps Connect"),
        ("og:type", kind),
        ("og:title", title),
        ("og:description", description),
        ("og:url", url),
    ]
    if image:
        tags.append(("og:image", image))
    lines = [f'<meta property="{k}" content="{html.escape(v)}">' for k, v in tags]
    card = "summary_large_image" if image else "summary"
    lines.append(f'<meta name="twitter:card" content="{card}">')
    lines.append(f'<link rel="canonical" href="{html.escape(url)}">')
    return "\n".join(lines)


def page(title, description, body, social):
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{html.escape(title)}</title>
<meta name="description" content="{html.escape(description)}">
{social}
<link rel="icon" href="../app/public/favicon-32.png">
<link rel="stylesheet" href="../app/src/design/tokens.css">
<link rel="alternate" type="application/atom+xml" title="Gramps Connect blog" href="feed.xml">
<style>{STYLE}</style>
</head>
<body>
<div class="wrap">
<nav>
  <a class="home" href="../"><img src="../app/src/assets/icons/gramps-connect-logo.svg" alt="">Gramps Connect</a>
  <a href="./">Blog</a>
  <a href="../tour/">Tours</a>
  <a href="../docs/">Documentation</a>
  <a href="feed.xml">Feed</a>
</nav>
{body}
<footer>
  <!-- Generated by scripts/build-blog.py from blog/posts/; edit the .md, not this file. -->
  Gramps Connect is free software under the AGPL-3.0-or-later licence.
</footer>
</div>
<script>{PAGE_JS}</script>
</body>
</html>
"""


def byline(post):
    parts = [f'<time datetime="{post["date"]}">{nice_date(post["date"])}</time>']
    if post["author"]:
        parts.append(html.escape(post["author"]))
    return " · ".join(parts)


def post_url(post):
    return f"{BLOG_URL}{post['slug']}.html"


def thumbnail_url(post):
    """The thumbnail's full address, or "" when the post has none."""
    if not post["thumbnail"]:
        return ""
    return urllib.parse.urljoin(post_url(post), post["thumbnail"])


def build_index(posts):
    items = []
    for p in posts:
        summary = f"<p>{html.escape(p['summary'])}</p>" if p["summary"] else ""
        # The title link already names the post, so the picture is a second
        # way in rather than more to read: empty alt, out of the tab order.
        thumb = (
            f'<a class="thumb" href="{p["slug"]}.html" tabindex="-1" aria-hidden="true">'
            f'<img src="{html.escape(p["thumbnail"])}" alt="" loading="lazy"></a>'
            if p["thumbnail"] else ""
        )
        items.append(
            f'<li><div class="text"><h2><a href="{p["slug"]}.html">{html.escape(p["title"])}</a></h2>'
            f'<p class="meta">{byline(p)}</p>{summary}</div>{thumb}</li>'
        )
    body = (
        "<h1>Blog</h1>\n"
        '<p class="meta">News, new features and behind-the-scenes notes on Gramps Connect.</p>\n'
        f'<ul class="post-list">\n{chr(10).join(items) or "<li>No posts yet.</li>"}\n</ul>'
    )
    description = "News and notes from the Gramps Connect project."
    image = thumbnail_url(posts[0]) if posts else ""
    return page(
        "Gramps Connect blog", description, body,
        social_tags("Gramps Connect blog", description, BLOG_URL, image, "website"),
    )


# The ways to support the project, at the bottom of every post and its feed
# entry. Ko-fi first: it needs no account, so it's the one for family
# members. Same links as the README, FUNDING.yml and the wiki's FAQ.
SUPPORT_HTML = (
    '<aside class="support">\n'
    "<p><strong>Support Gramps Connect.</strong> It's free and open source, "
    "and stays that way. If it's useful to you or your family, you can help "
    "pay for its development.</p>\n"
    '<p class="buttons">'
    '<a class="ko-fi" href="https://ko-fi.com/dsblank">Give on Ko-fi</a> '
    '<a class="sponsors" href="https://github.com/sponsors/dsblank">Sponsor on GitHub</a>'
    "</p>\n"
    "<p>Ko-fi takes a card or PayPal and needs no account. GitHub Sponsors is "
    "for people who already have a GitHub account.</p>\n"
    "</aside>"
)


def with_support(body):
    """The post's HTML with the support box added: just before its closing
    "Try it" section (where to get Gramps Connect and ask questions), which
    stays the very end of the post, or at the end when it has none."""
    i = body.rfind("<h2>Try it</h2>")
    if i == -1:
        return f"{body}\n{SUPPORT_HTML}"
    return f"{body[:i]}{SUPPORT_HTML}\n{body[i:]}"


def build_post(post):
    body = (
        f"<article>\n<h1>{html.escape(post['title'])}</h1>\n"
        f'<p class="meta">{byline(post)}</p>\n{with_support(post["html"])}\n</article>\n'
        '<p class="back"><a href="./">&larr; All posts</a></p>'
    )
    description = post["summary"] or post["title"]
    return page(
        f"{post['title']} · Gramps Connect", description, body,
        social_tags(post["title"], description, post_url(post), thumbnail_url(post), "article"),
    )


RELATIVE_URL_RE = re.compile(r'(\b(?:src|href)=")([^"#][^"]*)(")')


def absolute_urls(body, base):
    """Feed readers show a post away from the site, so its relative links
    and images (img/x.jpg, ../tour/) must become full addresses."""
    def fix(m):
        url = m.group(2)
        if re.match(r"^[a-z][a-z0-9+.-]*:", url) or url.startswith("/"):
            return m.group(0)
        return m.group(1) + urllib.parse.urljoin(base, url) + m.group(3)
    return RELATIVE_URL_RE.sub(fix, body)


def build_feed(posts):
    now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    updated = f"{posts[0]['date']}T00:00:00Z" if posts else now
    entries = []
    for p in posts:
        url = post_url(p)
        author = f"<author><name>{html.escape(p['author'])}</name></author>" if p["author"] else ""
        # Media RSS's thumbnail, the element feed readers look for when a
        # feed names an entry's picture outright.
        thumb = (
            f'<media:thumbnail url="{html.escape(thumbnail_url(p))}"/>'
            if p["thumbnail"] else ""
        )
        entries.append(
            f"""  <entry>
    <title>{html.escape(p['title'])}</title>
    <link href="{url}"/>
    <id>{url}</id>
    <updated>{p['date']}T00:00:00Z</updated>
    {author}
    {thumb}
    <summary>{html.escape(p['summary'])}</summary>
    <content type="html">{html.escape(absolute_urls(with_support(p['html']), url))}</content>
  </entry>"""
        )
    return f"""<?xml version="1.0" encoding="utf-8"?>
<?xml-stylesheet type="text/xsl" href="feed.xsl"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/">
  <title>Gramps Connect blog</title>
  <link href="{BLOG_URL}"/>
  <link rel="self" href="{BLOG_URL}feed.xml"/>
  <id>{BLOG_URL}</id>
  <updated>{updated}</updated>
  <author><name>Gramps Connect</name></author>
{chr(10).join(entries)}
</feed>
"""


def build_sitemap(posts):
    """The pages search engines should know about, apart from docs/. Each
    tour's own page is left out: it only sends people on to the player."""
    urls = [SITE, f"{SITE}tour/", BLOG_URL, *(post_url(p) for p in posts)]
    lines = "\n".join(f"<url><loc>{html.escape(u)}</loc></url>" for u in urls)
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        f"{lines}\n</urlset>\n"
    )


def first_committed():
    """{post file name: Unix time of the commit that added it}, from git.
    Empty when git isn't available."""
    try:
        out = subprocess.run(
            ["git", "log", "--diff-filter=A", "--format=%x00%ct", "--name-only",
             "--", str(POSTS)],
            cwd=ROOT, capture_output=True, text=True, check=True).stdout
    except (OSError, subprocess.CalledProcessError):
        return {}
    added = {}
    for chunk in out.split("\0")[1:]:
        when, *names = chunk.split()
        for name in names:
            # git log runs newest first, so the last one seen is the first add.
            added[pathlib.Path(name).name] = int(when)
    return added


def main():
    paths = sorted(POSTS.glob("*.md"))
    posts = [read_post(p) for p in paths]
    added = first_committed()
    for path, post in zip(paths, posts):
        post["added"] = added.get(path.name, float("inf"))
    posts = [p for p in posts if not p["draft"]]
    # Same date: the one committed most recently (or not yet) first.
    posts.sort(key=lambda p: (p["date"], p["added"], p["slug"]), reverse=True)

    wanted = {f"{p['slug']}.html" for p in posts}
    for old in BLOG.glob("*.html"):
        if old.name != "index.html" and old.name not in wanted:
            old.unlink()
            print(f"removed {old.relative_to(ROOT)}")

    (BLOG / "index.html").write_text(build_index(posts), encoding="utf-8")
    for p in posts:
        (BLOG / f"{p['slug']}.html").write_text(build_post(p), encoding="utf-8")
    (BLOG / "feed.xml").write_text(build_feed(posts), encoding="utf-8")
    (ROOT / "sitemap.xml").write_text(build_sitemap(posts), encoding="utf-8")
    print(f"built {len(posts)} post(s) into {BLOG.relative_to(ROOT)}/")


if __name__ == "__main__":
    main()
