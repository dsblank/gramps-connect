// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../translationsApi", () => ({ fetchTranslations: async () => ({}) }));

import { setLanguage } from "../../i18n/i18n";
import { formatGoqlValue } from "../columnSettings";
import { CITATION_VIEW, EVENT_VIEW, MEDIA_VIEW, type ViewConfig } from "../views";

const column = (view: ViewConfig, key: string) => view.columns.find((c) => c.key === key)!;
const eventType = (value: number, string = "") => JSON.stringify({ _class: "EventType", value, string });

describe("list columns in the app's language", () => {
  beforeAll(async () => {
    // The app's real German files.
    vi.stubGlobal("fetch", async (url: string) => new Response(readFileSync(join(__dirname, "../../../public", url), "utf8")));
    await setLanguage("de");
  });
  afterAll(async () => {
    await setLanguage("en");
    vi.unstubAllGlobals();
  });

  it("event types, a made-up one as written", () => {
    const { toDisplay } = column(EVENT_VIEW, "event_type");
    expect(toDisplay!(eventType(12))).toBe("Geburt");
    expect(toDisplay!(eventType(0, "Voyage"))).toBe("Voyage");
    expect(toDisplay!(null)).toBe("");
  });

  it("a citation's confidence", () => {
    expect(column(CITATION_VIEW, "confidence").toDisplay!(4)).toBe("Sehr hoch");
  });

  it("a media item's type, still cached in English", () => {
    const { toSql, toDisplay } = column(MEDIA_VIEW, "category");
    expect(toSql!("image/png", {})).toBe("Image");
    expect(toDisplay!("Image")).toBe("Bild");
  });

  it("a type in a column someone added", () => {
    expect(formatGoqlValue(eventType(12))).toBe("Geburt");
  });
});
