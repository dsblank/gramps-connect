// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, renderWithProviders, screen, waitFor } from "../../testUtils/renderWithProviders";

vi.mock("../../auth/auth", () => ({ getToken: vi.fn(async () => "tok"), hasPermissions: () => true }));
vi.mock("../../store/startExport", () => ({ startTreeExport: vi.fn() }));
vi.mock("../../store/apiFetch", () => ({ apiFetch: vi.fn() }));

import { apiFetch } from "../../store/apiFetch";
import { startTreeExport } from "../../store/startExport";

// jsdom has no scrollIntoView; Mantine's Select calls it when it opens
Element.prototype.scrollIntoView = vi.fn();

const EXPORTERS = [
  { name: "Gramps _XML", extension: "gramps", description: "", module: "" },
  { name: "GEDCOM", extension: "ged", description: "", module: "" },
];

/** A server that knows `place_rules` gets as far as the missing format
 * (404); an older one refuses the argument (422). */
function server(placeRulesStatus: number) {
  vi.mocked(apiFetch).mockImplementation(async (input) =>
    String(input).includes("place_rules")
      ? new Response("{}", { status: placeRulesStatus })
      : new Response(JSON.stringify(EXPORTERS), { status: 200 })
  );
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
  fireEvent.click(screen.getByRole("textbox", { name: field }));
  fireEvent.click(await screen.findByRole("option", { name: option, hidden: true }));
}

describe("ExportDialog, places only", () => {
  beforeEach(() => vi.clearAllMocks());

  it("exports only the places, without the choices about people", async () => {
    server(404);
    await openDialog();
    await waitFor(() => expect(screen.getByRole("option", { name: "Places only", hidden: true })).toBeTruthy());
    await choose("What to export", "Places only");
    expect(await screen.findByText(/^Every place, with its notes/)).toBeTruthy();
    expect(screen.queryByText("Starting from")).toBeNull();
    fireEvent.click(screen.getByText(/Options \(2\)/));
    expect(screen.queryByText("Living People")).toBeNull();
    expect(screen.queryByText("Exclude records nothing links to")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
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
    const params = vi.mocked(startTreeExport).mock.calls[0][2];
    expect(params.place_rules).toBeUndefined();
    expect(params.living).toBe("IncludeAll");
  });

  it("isn't offered when the server doesn't know place_rules", async () => {
    server(422);
    await openDialog();
    await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByRole("option", { name: "Places only", hidden: true })).toBeNull();
  });
});
