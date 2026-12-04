// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, renderWithProviders, screen } from "../../../testUtils/renderWithProviders";
import { blank, GENDER, type GrampsRecord, type Records } from "../../../store/board/records";

// No network: searches and record loads come back empty.
vi.mock("../../../store/searchApi", () => ({ fetchSearch: vi.fn(async () => ({ hits: [] })) }));
vi.mock("../../../store/board/records", async (orig) => ({ ...(await orig<object>()), loadRecords: vi.fn(async () => ({})) }));
// The tree's display settings, set per test (citation formats).
const display = vi.hoisted(() => ({ citation: null as null | { formatter: string; templates: { id: string; name: string; source: string; citation: string }[] } }));
vi.mock("../../../store/displaySettings", async (orig) => {
  const mod = await orig<typeof import("../../../store/displaySettings")>();
  return { ...mod, useDisplaySettings: () => mod.normalizeDisplaySettings(display.citation ? { citation: display.citation } : {}) };
});
// The Media list (for its folders): no sql.js here, a stand-in with a few folders.
vi.mock("../../../store/registry", async (orig) => ({
  ...(await orig<object>()),
  getViewStore: () => ({ whenFullyLoaded: async () => {}, readColumns: () => [["Census/1900", "", 0], ["Photos", "", 0]] }),
}));
vi.mock("../../../auth/auth", async (orig) => ({ ...(await orig<object>()), getToken: vi.fn(async () => "tok") }));

import { againIds, answered, goTo, LeadGuide, madeFor, NEW_LEAD, pruneLead, readLead, type LeadActions, type LeadState } from "../LeadGuide";

const person = (handle: string, first: string, extra: Record<string, unknown> = {}) =>
  blank<GrampsRecord>("Person", {
    handle, gramps_id: handle, gender: GENDER.FEMALE,
    primary_name: blank("Name", { first_name: first, surname_list: [blank("Surname", { surname: "Miller" })] }),
    ...extra,
  });
const records: Records = { anna: person("anna", "Anna"), ruth: person("ruth", "Ruth") };

function actions(): LeadActions {
  return {
    onFile: vi.fn(async () => {}), onMedia: vi.fn(async () => {}), onWhat: vi.fn(), onSource: vi.fn(), onWhere: vi.fn(), onPerson: vi.fn(), onRelate: vi.fn(), onEvent: vi.fn(),
    onRole: vi.fn(), onHome: vi.fn(), onSave: vi.fn(), onStep: vi.fn(), onAnother: vi.fn(), onClose: vi.fn(), onAgain: vi.fn(), onAttach: vi.fn(),
  };
}
const at = (step: LeadState["step"], extra: Partial<LeadState> = {}): LeadState => ({ ...NEW_LEAD, step, ...extra });

describe("LeadGuide", () => {
  it("starts with the file, and can go on without one", () => {
    const a = actions();
    renderWithProviders(<LeadGuide lead={at("file")} records={records} home={null} actions={a} />);
    expect(screen.getByText("Start with the evidence itself.")).toBeTruthy();
    fireEvent.click(screen.getByText("I don't have a copy"));
    expect(a.onStep).toHaveBeenCalledWith("what");
  });

  it("uploads into the folder chosen, and remembers it", async () => {
    const a = actions();
    const { unmount } = renderWithProviders(<LeadGuide lead={at("file")} records={records} home={null} actions={a} />);
    fireEvent.change(screen.getByPlaceholderText("Media (the top)"), { target: { value: " Census/1910/ " } });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(["x"], "page.jpg", { type: "image/jpeg" });
    fireEvent.change(input, { target: { files: [file] } });
    await vi.waitFor(() => expect(a.onFile).toHaveBeenCalledWith(file, "Census/1910"));
    unmount();
    renderWithProviders(<LeadGuide lead={at("file")} records={records} home={null} actions={actions()} />);
    expect((screen.getByPlaceholderText("Media (the top)") as HTMLInputElement).value).toBe("Census/1910");
    localStorage.clear();
  });

  it("prefills the title from the kind and passes it on", () => {
    const a = actions();
    renderWithProviders(<LeadGuide lead={at("what")} records={records} home={null} actions={a} />);
    fireEvent.click(screen.getByText("Marriage certificate"));
    fireEvent.click(screen.getByText("Next"));
    expect(a.onWhat).toHaveBeenCalledWith("Marriage certificate", "Marriage certificate", [], null);
  });

  it("can be part of a source already on the board, asking where in it", () => {
    const a = actions();
    const withSource: Records = { ...records, S1: blank<GrampsRecord>("Source", { handle: "S1", gramps_id: "S1", title: "1870 census" }) };
    renderWithProviders(<LeadGuide lead={at("what")} records={withSource} home={null} actions={a} />);
    fireEvent.click(screen.getByText("Census page"));
    fireEvent.click(screen.getByText("1870 census"));
    fireEvent.change(screen.getByLabelText("Where in it?"), { target: { value: "page 12" } });
    fireEvent.click(screen.getByText("Next"));
    expect(a.onSource).toHaveBeenCalledWith("S1", "page 12", "Census page", []);
    expect(a.onWhat).not.toHaveBeenCalled();
  });

  it("asks who you are without a Home person, and lists the people in the document", () => {
    renderWithProviders(<LeadGuide lead={at("who", { people: ["anna", "ruth"], newPeople: ["ruth"] })} records={records} home={null} actions={actions()} />);
    expect(screen.getByText("Who are you? Your family is suggested from there.")).toBeTruthy();
    expect(screen.getByText("In this document")).toBeTruthy();
    expect(screen.getAllByText("Anna Miller").length).toBeGreaterThan(0);
  });

  it("starts with the occasion the kind of document suggests", () => {
    const a = actions();
    renderWithProviders(<LeadGuide lead={at("occasion", { people: ["anna"], kind: "Death certificate" })} records={records} home="anna" actions={a} />);
    fireEvent.click(screen.getByText("Add the death"));
    expect(a.onEvent).toHaveBeenCalledWith(expect.objectContaining({ occasion: expect.objectContaining({ type: "DEATH" }) }));
  });

  it("adds an \"Other\" occasion without a name for it", () => {
    const a = actions();
    renderWithProviders(<LeadGuide lead={at("occasion", { people: ["anna"] })} records={records} home="anna" actions={a} />);
    fireEvent.click(screen.getByText("Other"));
    fireEvent.click(screen.getByText("Add the other"));
    expect(a.onEvent).toHaveBeenCalledWith(expect.objectContaining({ otherName: "" }));
  });

  it("asks how someone new is related even without a Home person", () => {
    renderWithProviders(<LeadGuide lead={at("who", { people: ["ruth", "anna"], newPeople: ["anna"] })} records={records} home={null} actions={actions()} />);
    expect(screen.getByText("How are they related?")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Tie/ }).hasAttribute("disabled") || screen.getByRole("button", { name: /Tie/ }).getAttribute("data-disabled")).toBeTruthy();
    expect(screen.getByText("Not sure yet")).toBeTruthy();
  });

  it("offers the occasions and adds one", () => {
    const a = actions();
    renderWithProviders(<LeadGuide lead={at("occasion", { people: ["anna"] })} records={records} home="anna" actions={a} />);
    fireEvent.click(screen.getByText("Birth"));
    fireEvent.change(screen.getByLabelText("When? (a year is fine)"), { target: { value: "1935" } });
    fireEvent.click(screen.getByText("Add the birth"));
    expect(a.onEvent).toHaveBeenCalledWith(expect.objectContaining({ who1: "anna", existing: null, place: null }));
  });

  it("asks the others' parts, then finishes", () => {
    const a = actions();
    const { unmount } = renderWithProviders(<LeadGuide lead={at("roles", { people: ["anna", "ruth"], eventPeople: ["anna"], event: null })} records={records} home="anna" actions={a} />);
    fireEvent.click(screen.getByText("Witness"));
    expect(a.onRole).toHaveBeenCalledWith("ruth", expect.objectContaining({ role: "WITNESS" }));
    unmount();
    renderWithProviders(<LeadGuide lead={at("done", { title: "Wedding photo" })} records={records} home="anna" actions={a} />);
    fireEvent.click(screen.getByText("Another document"));
    expect(a.onAnother).toHaveBeenCalled();
  });

  it("lets the kind choose where the file goes, and changes it", () => {
    const a = actions();
    renderWithProviders(<LeadGuide lead={at("what", { media: "M1" })} records={records} home={null} actions={a} />);
    expect(screen.getByText("Attach the file to")).toBeTruthy();
    fireEvent.click(screen.getByText("Census page"));
    expect(a.onAttach).toHaveBeenLastCalledWith(["citation"]);
    fireEvent.click(screen.getByText("The people in it"));
    expect(a.onAttach).toHaveBeenLastCalledWith(["source", "citation", "event"]);
  });

  it("doesn't ask where the file goes when there's no file", () => {
    renderWithProviders(<LeadGuide lead={at("what")} records={records} home={null} actions={actions()} />);
    expect(screen.queryByText("Attach the file to")).toBeNull();
  });

  it("goes back a step, and to any step visited from the progress bar", () => {
    const a = actions();
    const lead = goTo(goTo(goTo(at("file"), "what"), "where"), "who");
    renderWithProviders(<LeadGuide lead={lead} records={records} home="anna" actions={a} />);
    fireEvent.click(screen.getByText(/Back/));
    expect(a.onStep).toHaveBeenLastCalledWith("where");
    fireEvent.click(screen.getByRole("button", { name: "What is it?" }));
    expect(a.onStep).toHaveBeenLastCalledWith("what");
    // Steps not visited yet aren't a way to skip ahead.
    expect(screen.queryByRole("button", { name: "What's the occasion?" })).toBeNull();
  });

  it("shows an earlier answer, to continue or answer again", () => {
    const a = actions();
    const lead = goTo(goTo(goTo(madeFor({ ...at("file"), title: "1900 census", source: "S1", citation: "C1" }, "what", "c1"), "what"), "where"), "who");
    renderWithProviders(<LeadGuide lead={{ ...lead, step: "what" }} records={records} home={null} actions={a} againCount={{ what: 3 }} />);
    expect(screen.getByText("1900 census")).toBeTruthy();
    expect(screen.getByText(/takes back 3 loose ends/)).toBeTruthy();
    fireEvent.click(screen.getByText("Continue"));
    expect(a.onStep).toHaveBeenLastCalledWith("where");
    fireEvent.click(screen.getByText("Answer again"));
    expect(a.onAgain).toHaveBeenCalledWith("what");
  });

  it("doesn't offer to answer again once the answer is saved", () => {
    renderWithProviders(<LeadGuide lead={at("what", { title: "1900 census", source: "S1", citation: "C1" })} records={records} home={null} actions={actions()} againCount={{ what: 0 }} />);
    expect(screen.queryByText("Answer again")).toBeNull();
    expect(screen.getByText("This answer is saved in the tree now. Change it there.")).toBeTruthy();
  });
});

describe("More details for the citation", () => {
  it("is closed until asked for, then asks what the format writes out", () => {
    const a = actions();
    renderWithProviders(<LeadGuide lead={at("what")} records={records} home={null} actions={a} />);
    expect(screen.queryByLabelText("Author")).toBeNull();
    fireEvent.click(screen.getByText(/More details for the citation/));
    // Gramps' standard format: the source's author, publication info and
    // abbreviation, the citation's page and date.
    for (const label of ["Author", "Publication info", "Abbreviation", "Page", "Date"]) expect(screen.getByLabelText(label)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("A short title"), { target: { value: "1900 census" } });
    fireEvent.change(screen.getByLabelText("Page"), { target: { value: "sheet 4" } });
    fireEvent.click(screen.getByText("Next"));
    expect(a.onWhat).toHaveBeenCalledWith("1900 census", null, [{ on: "citation", key: "field:page", value: "sheet 4" }], null);
    // Open stays open for next time.
    expect(localStorage.getItem("gramps-connect:leadDetailsOpen") ?? Object.entries(localStorage).find(([k]) => k.endsWith("leadDetailsOpen"))?.[1]).toBe("1");
    localStorage.clear();
  });
});

describe("choosing a citation format by how it looks", () => {
  it("shows each of the tree's formats writing this citation, as it's typed", async () => {
    const { STARTER_TEMPLATES } = await import("../../../store/citationTemplateSyntax");
    const archive = STARTER_TEMPLATES.find((x) => x.name === "Archive record")!;
    const book = STARTER_TEMPLATES.find((x) => x.name === "Book")!;
    display.citation = { formatter: "legacy", templates: [{ id: "t1", ...archive }, { id: "t2", ...book }] };
    localStorage.setItem(Object.keys(localStorage).find((k) => k.endsWith("leadDetailsOpen")) ?? "gramps-connect:leadDetailsOpen", "1");
    const a = actions();
    try {
      renderWithProviders(<LeadGuide lead={at("what")} records={records} home={null} actions={a} />);
      if (!screen.queryByLabelText("Page")) fireEvent.click(screen.getByText(/More details for the citation/));
      fireEvent.change(screen.getByLabelText("A short title"), { target: { value: "1900 census" } });
      fireEvent.change(screen.getByLabelText("Page"), { target: { value: "sheet 4" } });
      // The tree's own (Legacy) and each template, each writing this citation.
      expect(screen.getAllByText("\"1900 census\"").length).toBeGreaterThan(0);
      expect(screen.getAllByText("sheet 4").length).toBeGreaterThan(1);
      // Picking one asks for what it writes out, and shows it at once.
      expect(screen.queryByLabelText("Film")).toBeNull();
      fireEvent.click(screen.getByText("Archive record"));
      fireEvent.change(screen.getByLabelText("Film"), { target: { value: "1241234" } });
      expect(screen.getByText("sheet 4; microfilm 1241234")).toBeTruthy();
      fireEvent.click(screen.getByText("Next"));
      expect(a.onWhat).toHaveBeenCalledWith("1900 census", null, expect.arrayContaining([{ on: "citation", key: "attr:Film", value: "1241234" }]), "Archive record");
    } finally {
      display.citation = null;
      localStorage.clear();
    }
  });
});

describe("the guide's answers and their loose ends", () => {
  const full = (): LeadState => {
    let l: LeadState = { ...NEW_LEAD, media: "M1", title: "Wedding photo", source: "S1", citation: "C1", repo: "R1", people: ["anna", "x"], newPeople: ["x"], rels: { x: "child of Anna" }, event: "E1", eventPeople: ["anna"], roles: { x: "Witness" } };
    for (const [k, id] of [["what", "c-what"], ["where", "c-where"], ["person:anna", "c-anna"], ["person:x", "c-x"], ["rel:x", "c-rel"], ["occasion", "c-ev"], ["role:x", "c-role"]]) l = madeFor(l, k, id);
    return l;
  };
  const ids = (l: LeadState) => new Set(Object.values(l.made).flat());

  it("keeps the same answers while their loose ends are all there", () => {
    const l = full();
    expect(pruneLead(l, ids(l))).toBe(l);
  });

  it("drops an answer whose loose end was taken back, and what hangs on it", () => {
    const l = full();
    const alive = ids(l);
    alive.delete("c-x");
    alive.delete("c-rel");
    alive.delete("c-role");
    const p = pruneLead(l, alive);
    expect(p.people).toEqual(["anna"]);
    expect(p.newPeople).toEqual([]);
    expect(p.rels).toEqual({});
    expect(p.roles).toEqual({});
    expect(p.citation).toBe("C1");
  });

  it("forgets the source, the repository and the occasion when theirs go", () => {
    const l = full();
    const p = pruneLead(l, new Set(["c-anna", "c-x", "c-rel", "c-role"]));
    expect(p).toMatchObject({ source: null, citation: null, repo: null, event: null, eventPeople: [], roles: {} });
  });

  it("answering the occasion again takes back the parts too; the file, everything it's on", () => {
    const l = full();
    expect(againIds(l, "occasion", []).sort()).toEqual(["c-ev", "c-role"]);
    expect(againIds(l, "file", [{ id: "a", touches: ["M1", "anna"] }, { id: "b", touches: ["anna"] }])).toEqual(["a"]);
    expect(answered(l, "where")).toBe(true);
    expect(answered({ ...l, repo: null }, "where")).toBe(false);
  });

  it("reads a lead kept before these fields existed", () => {
    const l = readLead({ step: "who", media: "M1", title: "x", people: [] });
    expect(l).toMatchObject({ step: "who", attach: ["source", "citation", "event", "people"], made: {}, trail: ["file", "who"] });
    expect(readLead({ step: "nowhere" })).toBeNull();
    expect(readLead(null)).toBeNull();
  });
});
