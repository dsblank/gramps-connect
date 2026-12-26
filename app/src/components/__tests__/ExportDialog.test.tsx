// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, renderWithProviders, screen, waitFor } from "../../testUtils/renderWithProviders";

vi.mock("../../auth/auth", () => ({ getToken: vi.fn(async () => "tok"), getTreeId: () => "tree", hasPermissions: () => true }));
vi.mock("../../store/startExport", () => ({ startTreeExport: vi.fn() }));
vi.mock("../../store/apiFetch", () => ({ apiFetch: vi.fn() }));
vi.mock("../../store/chartFilters", () => ({ loadChartFilters: vi.fn(async () => []) }));
vi.mock("../../store/goqlEnv", async (original) => ({
  ...(await original<typeof import("../../store/goqlEnv")>()),
  goqlEnvValues: vi.fn(async () => ({})),
}));

import { apiFetch } from "../../store/apiFetch";
import { loadChartFilters } from "../../store/chartFilters";
import { goqlEnvValues } from "../../store/goqlEnv";
import { startTreeExport } from "../../store/startExport";

// jsdom has no scrollIntoView; Mantine's Select calls it when it opens
Element.prototype.scrollIntoView = vi.fn();

const EXPORTERS = [
  { name: "Gramps _XML", extension: "gramps", description: "", module: "" },
  { name: "GEDCOM", extension: "ged", description: "", module: "" },
];

/** A server that knows `place_rules` gets as far as the missing format
 * (404); an older one refuses the argument (422). */
function server(placeRulesStatus: number, taggedPlaces = 0) {
  vi.mocked(apiFetch).mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("place_rules")) return new Response("{}", { status: placeRulesStatus });
    if (url.includes("/bookmarks")) return new Response(JSON.stringify({ places: ["p1"] }));
    if (url.includes("/tags/")) return new Response(JSON.stringify([{ handle: "t1", name: "Denmark", priority: 0 }]));
    if (url.includes("/places/query")) {
      return new Response('{"items": []}', { headers: { "X-Total-Count": String(taggedPlaces) } });
    }
    return new Response(JSON.stringify(EXPORTERS));
  });
}

/** The dialog keeps what the server answered for the session, so each test
 * loads it anew. */
async function openDialog() {
  vi.resetModules();
  const { ExportDialog } = await import("../ExportDialog");
  renderWithProviders(<ExportDialog opened onClose={() => {}} />);
  return screen.findByRole("textbox", { name: "What to export" });
}

async function choose(field: string, option: string) {
  fireEvent.click(screen.getByRole("textbox", { name: field, hidden: true }));
  fireEvent.click(await screen.findByRole("option", { name: option, hidden: true }));
}

describe("ExportDialog, places only", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it("exports only the places, without the choices about people", async () => {
    server(404);
    await openDialog();
    await waitFor(() => expect(screen.getByRole("option", { name: "Places only", hidden: true })).toBeTruthy());
    await choose("What to export", "Places only");
    expect(await screen.findByText(/^Places come with their notes/)).toBeTruthy();
    expect(screen.queryByText("Starting from")).toBeNull();
    fireEvent.click(screen.getByText(/Options \(2\)/));
    expect(screen.queryByText("Living People")).toBeNull();
    expect(screen.queryByText("Exclude records nothing links to")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(startTreeExport).toHaveBeenCalled());
    const [extension, , params, desc] = vi.mocked(startTreeExport).mock.calls[0];
    expect(extension).toBe("gramps");
    expect(params.place_rules).toContain("AllPlaces");
    expect(params.reference).toBeUndefined();
    expect(desc).toMatch(/places only/);
  });

  it("goes back to everyone for a format that can't hold places alone", async () => {
    server(404);
    await openDialog();
    await waitFor(() => expect(screen.getByRole("option", { name: "Places only", hidden: true })).toBeTruthy());
    await choose("What to export", "Places only");
    await choose("Format", "GEDCOM (.ged)");
    expect(screen.queryByRole("option", { name: "Places only", hidden: true })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(startTreeExport).toHaveBeenCalled());
    const params = vi.mocked(startTreeExport).mock.calls[0][2];
    expect(params.place_rules).toBeUndefined();
    expect(params.living).toBe("IncludeAll");
  });

  async function chooseTag() {
    await openDialog();
    await waitFor(() => expect(screen.getByRole("option", { name: "Places only", hidden: true })).toBeTruthy());
    await choose("What to export", "Places only");
    await choose("Which places", "Places with a tag");
    const exportButton = screen.getByRole("button", { name: "Export" }) as HTMLButtonElement;
    expect(exportButton.disabled).toBe(true);
    await choose("Choose a tag", "Denmark");
    return exportButton;
  }

  it("exports the places with a tag, once it has counted them", async () => {
    server(404, 12);
    const exportButton = await chooseTag();
    expect(await screen.findByText(/^12 places\. The places they're in/)).toBeTruthy();
    expect(exportButton.disabled).toBe(false);
    fireEvent.click(exportButton);
    expect(vi.mocked(startTreeExport).mock.calls[0][2].place_rules).toContain("t.handle == 't1'");
  });

  it("doesn't export a tag no place has", async () => {
    server(404, 0);
    const exportButton = await chooseTag();
    expect(await screen.findByText("No places found")).toBeTruthy();
    expect(exportButton.disabled).toBe(true);
  });

  it("isn't offered when the server doesn't know place_rules", async () => {
    server(422);
    await openDialog();
    await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByRole("option", { name: "Places only", hidden: true })).toBeNull();
  });
});

describe("ExportDialog, saved filters", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  const filters = (...list: { id: string; name: string; whereExpr: string | null; error: string | null }[]) =>
    vi.mocked(loadChartFilters).mockResolvedValueOnce(list);
  const exportButton = () => screen.getByRole<HTMLButtonElement>("button", { name: "Export" });

  it("exports the people a saved filter finds, and only what they link to", async () => {
    server(404);
    filters({ id: "f1", name: "Home_line", whereExpr: "(handle == Env.HOME_PERSON)", error: null });
    vi.mocked(goqlEnvValues).mockResolvedValueOnce({ HOME_PERSON: "h1" });
    await openDialog();
    await waitFor(() => expect(screen.getByRole("option", { name: "Home_line", hidden: true })).toBeTruthy());
    await choose("What to export", "Home_line");
    expect(await screen.findByText(/^The people this filter finds\. Records/)).toBeTruthy();
    expect(screen.queryByText("Starting from")).toBeNull();
    fireEvent.click(exportButton());
    await waitFor(() => expect(startTreeExport).toHaveBeenCalled());
    const [, , params, desc] = vi.mocked(startTreeExport).mock.calls[0];
    expect(params.person_rules).toContain("Env.HOME_PERSON");
    expect(params.env).toBe('{"HOME_PERSON":"h1"}');
    expect(params.reference).toBe("true");
    expect(desc).toMatch(/^Gramps XML export, Home_line — /);
  });

  it("says why a filter can't be used, and doesn't export", async () => {
    server(404);
    filters({ id: "f1", name: "Broken", whereExpr: null, error: "no home person is set" });
    await openDialog();
    await waitFor(() => expect(screen.getByRole("option", { name: "Broken", hidden: true })).toBeTruthy());
    await choose("What to export", "Broken");
    expect(await screen.findByText(/can't be used: no home person is set/)).toBeTruthy();
    expect(exportButton().disabled).toBe(true);
  });

  it("stays open with the reason when a value the filter needs is missing", async () => {
    server(404);
    filters({ id: "f1", name: "Mine", whereExpr: "(handle == Env.HOME_PERSON)", error: null });
    vi.mocked(goqlEnvValues).mockRejectedValueOnce(new Error("No home person is set"));
    await openDialog();
    await waitFor(() => expect(screen.getByRole("option", { name: "Mine", hidden: true })).toBeTruthy());
    await choose("What to export", "Mine");
    fireEvent.click(exportButton());
    expect(await screen.findByText(/No home person is set/)).toBeTruthy();
    expect(startTreeExport).not.toHaveBeenCalled();
  });

  it("aren't offered when the server doesn't take filters", async () => {
    server(422);
    await openDialog();
    await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(loadChartFilters).not.toHaveBeenCalled();
  });

  /** Place filters are asked for on their own, once Places only is chosen. */
  async function choosePlaceFilter(filter: { id: string; name: string; whereExpr: string | null; error: string | null }) {
    vi.mocked(loadChartFilters).mockImplementation(async (_token, namespace) => (namespace === "Place" ? [filter] : []));
    await openDialog();
    await waitFor(() => expect(screen.getByRole("option", { name: "Places only", hidden: true })).toBeTruthy());
    await choose("What to export", "Places only");
    await waitFor(() => expect(screen.getByRole("option", { name: filter.name, hidden: true })).toBeTruthy());
    await choose("Which places", filter.name);
  }

  it("exports the places a saved Place filter finds", async () => {
    server(404, 5);
    vi.mocked(goqlEnvValues).mockResolvedValue({ BOOKMARKED_PLACES: ["p1"] });
    await choosePlaceFilter({ id: "p", name: "My places", whereExpr: "(handle in Env.BOOKMARKED_PLACES)", error: null });
    expect(await screen.findByText(/^5 places\./)).toBeTruthy();
    fireEvent.click(exportButton());
    await waitFor(() => expect(startTreeExport).toHaveBeenCalled());
    const [, , params, desc] = vi.mocked(startTreeExport).mock.calls[0];
    expect(params.place_rules).toContain("Env.BOOKMARKED_PLACES");
    expect(params.env).toBe('{"BOOKMARKED_PLACES":["p1"]}');
    expect(params.person_rules).toBeUndefined();
    expect(desc).toMatch(/places only, My places — /);
  });

  it("never exports all places for a Place filter that can't be used", async () => {
    server(404, 5);
    await choosePlaceFilter({ id: "p", name: "Broken", whereExpr: null, error: "a rule is missing" });
    expect(await screen.findByText(/can't be used: a rule is missing/)).toBeTruthy();
    expect(exportButton().disabled).toBe(true);
  });
});

describe("ExportDialog, the last export's settings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.mocked(loadChartFilters).mockImplementation(async () => []);
  });

  const KEY = "gramps-connect:exportSettings";
  const remember = (settings: object) =>
    localStorage.setItem(KEY, JSON.stringify({ tree: { living: "IncludeAll", ...settings } }));
  const exportButton = () => screen.getByRole<HTMLButtonElement>("button", { name: "Export" });
  const field = (name: string) => screen.getByRole<HTMLInputElement>("textbox", { name });

  it("come back the next time, and are sent again", async () => {
    server(404);
    await openDialog();
    expect(screen.queryByText("Reset to defaults")).toBeNull();
    await choose("Format", "GEDCOM (.ged)");
    fireEvent.click(screen.getByText(/Options \(/));
    await choose("Living People", "Do not include living people");
    expect(screen.getByText("Everyone · living people left out · private records included")).toBeTruthy();
    fireEvent.click(exportButton());
    await waitFor(() => expect(startTreeExport).toHaveBeenCalledTimes(1));

    cleanup();
    await openDialog();
    expect(field("Format").value).toBe("GEDCOM (.ged)");
    fireEvent.click(exportButton());
    await waitFor(() => expect(startTreeExport).toHaveBeenCalledTimes(2));
    const [first, second] = vi.mocked(startTreeExport).mock.calls;
    expect(second[0]).toBe("ged");
    expect(second[2]).toEqual(first[2]);
    expect(second[2].living).toBe("ExcludeAll");
  });

  it("aren't saved without exporting", async () => {
    server(404);
    await openDialog();
    await choose("Format", "GEDCOM (.ged)");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("go back to the defaults with Reset", async () => {
    server(404);
    remember({ extension: "ged", living: "ExcludeAll", toggles: { private: true } });
    await openDialog();
    expect(screen.getByText("Everyone · living people left out · private records left out")).toBeTruthy();
    fireEvent.click(screen.getByText("Reset to defaults"));
    expect(screen.getByText("Everyone · living people included · private records included")).toBeTruthy();
    expect(field("Format").value).toBe("Gramps XML (.gramps)");
    expect(screen.queryByText("Reset to defaults")).toBeNull();
  });

  it("use the default format when the last one isn't installed", async () => {
    server(404);
    remember({ extension: "gone", living: "ExcludeAll" });
    await openDialog();
    expect(field("Format").value).toBe("Gramps XML (.gramps)");
    expect(screen.getByText(/living people left out/)).toBeTruthy();
  });

  it("don't export everyone when the saved filter is gone", async () => {
    server(404);
    remember({ people: "filter:f1" });
    await openDialog();
    expect(exportButton().disabled).toBe(true);
    expect(await screen.findByText(/isn't available any more/)).toBeTruthy();
    expect(exportButton().disabled).toBe(true);
    await choose("What to export", "Everyone");
    expect(screen.queryByText(/isn't available any more/)).toBeNull();
    expect(exportButton().disabled).toBe(false);
  });

  it("don't export everyone when the server can't do places only", async () => {
    server(422);
    remember({ extension: "gramps", people: "places" });
    await openDialog();
    expect(exportButton().disabled).toBe(true);
    expect(await screen.findByText(/isn't available any more/)).toBeTruthy();
    expect(field("What to export").value).toBe("Places only");
    expect(exportButton().disabled).toBe(true);
  });
});
