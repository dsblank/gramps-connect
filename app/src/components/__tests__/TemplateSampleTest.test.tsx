// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { fireEvent } from "@testing-library/react";
import { renderWithProviders, screen } from "../../testUtils/renderWithProviders";
import { SITE_TEMPLATES } from "../../store/citationPaste";
import { LEGACY_TEMPLATE, STARTER_TEMPLATES } from "../../store/citationTemplateSyntax";
import { TemplateSampleTest, trySample } from "../TemplateSampleTest";

const FIND_A_GRAVE =
  "Find a Grave, database and images (https://www.findagrave.com/memorial/229749789/samuel-etter: accessed 26 Nov 2026), memorial page for Samuel Etter (2 Jan 1758–15 Jan 1840), Find a Grave Memorial ID 229749789, citing Engle Farm Cemetery, South Annville Township, Lebanon County, Pennsylvania, USA; Maintained by Mosslady (contributor 48895586).";
const book = STARTER_TEMPLATES.find((s) => s.name === "Book")!;

describe("trySample", () => {
  it("reads a citation its template was written for", () => {
    const r = trySample(SITE_TEMPLATES[0], FIND_A_GRAVE);
    expect(r.kind).toBe("read");
    if (r.kind === "read") expect(r.guess.marks.map((m) => m.part)).toContain("citation:page");
  });
  it("says which blank can't be read back", () => {
    expect(trySample(LEGACY_TEMPLATE, FIND_A_GRAVE)).toEqual({ kind: "unreadable", expr: expect.any(String) });
  });
  it("says when its words aren't in the text", () => {
    expect(trySample(SITE_TEMPLATES[0], "Smith family Bible, page 3")).toEqual({ kind: "no-fit" });
  });
  it("says when it fits only by putting nearly everything in one part", () => {
    expect(trySample(book, FIND_A_GRAVE)).toMatchObject({ kind: "too-little" });
  });
});

describe("TemplateSampleTest", () => {
  it("shows how the template splits a pasted sample", async () => {
    renderWithProviders(<TemplateSampleTest template={SITE_TEMPLATES[0]} />);
    fireEvent.change(screen.getByRole("textbox", { name: /Try it on a pasted citation/ }), { target: { value: FIND_A_GRAVE } });
    expect(await screen.findByText("It writes this text back exactly.")).toBeInTheDocument();
    expect(document.querySelector('mark[data-tag="Page or number"]')).toHaveTextContent(/^229749789$/);
  });
});
