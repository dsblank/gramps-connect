import { afterEach, describe, expect, it } from "vitest";
import { formatHash, isForeignRoute, isHomeKey, setRouteTreeSource, isStorelessKey, isSubjectKey, isVisualKey, parseHash } from "../hash";

describe("parseHash", () => {
  it("reads a plain view route", () => {
    expect(parseHash("#/place")).toEqual({ viewKey: "place", handle: null, subject: null, treeId: null });
  });

  it("reads a view route's selected handle", () => {
    expect(parseHash("#/place/abc123")).toEqual({ viewKey: "place", handle: "abc123", subject: null, treeId: null });
  });

  it("falls back to Home for a missing or unknown key", () => {
    for (const hash of ["", "#", "#/", "#/nonsense"]) {
      expect(parseHash(hash)).toEqual({ viewKey: "home", handle: null, subject: null, treeId: null });
    }
  });

  it("reads an unscoped visual route", () => {
    expect(parseHash("#/map")).toEqual({ viewKey: "map", handle: null, subject: null, treeId: null });
  });

  it("reads a visual's subject", () => {
    expect(parseHash("#/map/person:abc123")).toEqual({
      viewKey: "map",
      handle: null,
      subject: { type: "person", handle: "abc123" },
      treeId: null,
    });
  });

  it("degrades an unusable subject to the whole-tree visual rather than to no page", () => {
    // A type that can't be scoped, a bare handle with no type, an empty
    // handle -- all of them stale/hand-edited URLs that should still land on
    // a working map.
    for (const hash of ["#/map/note:abc123", "#/map/abc123", "#/map/person:", "#/map/:abc123"]) {
      expect(parseHash(hash)).toEqual({ viewKey: "map", handle: null, subject: null, treeId: null });
    }
  });

  it("never puts a selection handle on a visual route", () => {
    // A visual has no table and no selection to restore -- the second
    // segment is only ever a subject there.
    expect(parseHash("#/timeline/abc123").handle).toBeNull();
  });

  it("reads the Home route", () => {
    expect(parseHash("#/home")).toEqual({ viewKey: "home", handle: null, subject: null, treeId: null });
  });
});

describe("formatHash", () => {
  it("round-trips every route shape through parseHash", () => {
    for (const route of [
      { viewKey: "place", handle: null, subject: null, treeId: null },
      { viewKey: "place", handle: "abc123", subject: null, treeId: null },
      { viewKey: "map", handle: null, subject: null, treeId: null },
      { viewKey: "timeline", handle: null, subject: { type: "person", handle: "abc123" }, treeId: null },
      { viewKey: "person", handle: "abc123", subject: null, treeId: "3f2a-tree" },
      { viewKey: "map", handle: null, subject: { type: "place", handle: "p1" }, treeId: "3f2a-tree" },
      { viewKey: "home", handle: null, subject: null, treeId: null },
    ]) {
      expect(parseHash(formatHash(route))).toEqual(route);
    }
  });

  it("ignores a subject on a non-visual route", () => {
    // Guards useHistorySync's outward sync, which passes the current subject
    // whenever the active route is a visual and null otherwise -- a leaked
    // subject must not be able to invent a route nothing can parse back.
    expect(formatHash({ viewKey: "place", handle: "abc123", subject: { type: "person", handle: "x" } }))
      .toBe("#/place/abc123");
  });

  it("drops the subject segment when there is no subject", () => {
    expect(formatHash({ viewKey: "map", handle: null, subject: null, treeId: null })).toBe("#/map");
  });
});

describe("key predicates", () => {
  it("recognizes the visual keys and nothing else", () => {
    for (const key of ["map", "timeline", "tree", "search", "changed", "visited", "bookmarks", "unconnected"]) expect(isVisualKey(key)).toBe(true);
    expect(isVisualKey("place")).toBe(false);
  });

  it("parses #/changed as a page with no handle or subject", () => {
    expect(parseHash("#/changed")).toEqual({ viewKey: "changed", handle: null, subject: null, treeId: null });
    expect(formatHash({ viewKey: "changed" })).toBe("#/changed");
  });

  it("recognizes exactly the four scopable types", () => {
    for (const key of ["person", "family", "event", "place"]) expect(isSubjectKey(key)).toBe(true);
    for (const key of ["note", "media", "tag", "map"]) expect(isSubjectKey(key)).toBe(false);
  });

  it("recognizes the Home key, and no view key, as Home", () => {
    expect(isHomeKey("home")).toBe(true);
    expect(isHomeKey("place")).toBe(false);
    expect(isHomeKey("map")).toBe(false);
  });

  it("treats Home and both visuals, and nothing else, as storeless", () => {
    for (const key of ["home", "map", "timeline"]) expect(isStorelessKey(key)).toBe(true);
    for (const key of ["place", "person"]) expect(isStorelessKey(key)).toBe(false);
  });
});

describe("tree prefix", () => {
  afterEach(() => setRouteTreeSource(() => null));

  it("reads the tree a link was made in", () => {
    expect(parseHash("#/t/abc-123/person/h1")).toEqual({ viewKey: "person", handle: "h1", subject: null, treeId: "abc-123" });
    expect(parseHash("#/t/abc-123")).toEqual({ viewKey: "home", handle: null, subject: null, treeId: "abc-123" });
  });

  it("prefixes every formatted route with the session's tree", () => {
    setRouteTreeSource(() => "abc-123");
    expect(formatHash({ viewKey: "person", handle: "h1" })).toBe("#/t/abc-123/person/h1");
    expect(formatHash({ viewKey: "map", subject: { type: "place", handle: "p1" } })).toBe("#/t/abc-123/map/place:p1");
    expect(formatHash({ viewKey: "home", treeId: null })).toBe("#/home");
  });

  it("leaves the prefix off without a tree (single-tree server)", () => {
    expect(formatHash({ viewKey: "person", handle: "h1" })).toBe("#/person/h1");
  });

  it("only calls a route foreign when both sides name different trees", () => {
    setRouteTreeSource(() => "mine");
    expect(isForeignRoute(parseHash("#/t/other/person/h1"))).toBe(true);
    expect(isForeignRoute(parseHash("#/t/mine/person/h1"))).toBe(false);
    expect(isForeignRoute(parseHash("#/person/h1"))).toBe(false);
    setRouteTreeSource(() => null);
    expect(isForeignRoute(parseHash("#/t/other/person/h1"))).toBe(false);
  });
});
