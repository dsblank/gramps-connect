// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen } from "../../testUtils/renderWithProviders";

vi.mock("../../auth/auth", () => ({ getToken: vi.fn(async () => "tok"), hasPermissions: () => true }));
vi.mock("../../store/metadataApi", () => ({
  fetchMetadata: vi.fn(async () => ({ locale: { language: "en" }, object_counts: { people: 3 } })),
}));
vi.mock("../../store/startExport", () => ({ downloadBackup: vi.fn() }));
vi.mock("../../store/importApi", async (original) => ({
  ...(await original<typeof import("../../store/importApi")>()),
  previewImport: vi.fn(),
  runImport: vi.fn(),
}));

vi.mock("../../store/taskApi", async (original) => ({
  ...(await original<typeof import("../../store/taskApi")>()),
  waitForTask: vi.fn(async () => ({ state: "FAILURE", info: "bad file" })),
}));

import { previewImport, runImport } from "../../store/importApi";
import { fetchMetadata } from "../../store/metadataApi";
import { downloadBackup } from "../../store/startExport";
import { ImportDialog } from "../ImportDialog";

async function preview(text: string, counts: Record<string, number> | null) {
  vi.mocked(previewImport).mockResolvedValue(
    counts ? { kind: "result", result: { counts, messages: [] } } : { kind: "task", task: { id: "1" } }
  );
  const user = userEvent.setup();
  renderWithProviders(<ImportDialog opened onClose={() => {}} />);
  await screen.findByText("Choose file");
  await user.upload(
    document.querySelector<HTMLInputElement>('input[type="file"]')!,
    new File([text], "places.csv", { type: "text/csv" })
  );
  await user.click(screen.getByRole("button", { name: "Preview" }));
  return user;
}

describe("ImportDialog", () => {
  beforeEach(() => {
    vi.mocked(previewImport).mockReset();
    vi.mocked(runImport).mockReset();
  });

  it("says so, and offers no Import, when nothing was found in the file", async () => {
    await preview("Name,ID\nDanmark,P1", { people: 0, places: 0 });
    expect(await screen.findByText("Nothing to import")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Import" })).toBeNull();
  });

  it("previews and imports the same converted copy of a translated CSV file", async () => {
    vi.mocked(runImport).mockRejectedValue(new Error("stop here"));
    const user = await preview("Sted,Navn\n[P1],Danmark", { places: 1 });
    await user.click(await screen.findByRole("button", { name: "Import" }));
    await screen.findByText("stop here");
    const sent = vi.mocked(previewImport).mock.calls[0][2];
    expect(new TextDecoder().decode(await sent.arrayBuffer())).toBe("Place,Name\r\n[P1],Danmark");
    expect(vi.mocked(runImport).mock.calls[0][2]).toBe(sent);
  });

  it("offers a backup first, and holds the import until it's made", async () => {
    let finish = (_downloaded: boolean) => {};
    vi.mocked(downloadBackup).mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const user = await preview("Place,Name\n[P1],Danmark", { places: 1 });
    await user.click(await screen.findByRole("button", { name: "Back Up Tree" }));
    const importButton = screen.getByRole("button", { name: "Import" }) as HTMLButtonElement;
    expect(importButton.disabled).toBe(true);
    finish(true);
    expect(await screen.findByText("The backup is in your downloads.")).toBeTruthy();
    expect(importButton.disabled).toBe(false);
  });

  it("says when the backup didn't work, and still lets you choose", async () => {
    vi.mocked(downloadBackup).mockRejectedValue(new Error("disk full"));
    const user = await preview("Place,Name\n[P1],Danmark", { places: 1 });
    await user.click(await screen.findByRole("button", { name: "Back Up Tree" }));
    expect(await screen.findByText(/disk full/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Import" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("offers no backup of an empty tree", async () => {
    vi.mocked(fetchMetadata).mockResolvedValueOnce({ object_counts: { people: 0 } } as any);
    await preview("Place,Name\n[P1],Danmark", { places: 1 });
    expect(await screen.findByRole("button", { name: "Import" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Back Up Tree" })).toBeNull();
  });

  it("reports a preview that failed on the server, instead of an empty file", async () => {
    await preview("Place,Name\n[P1],Danmark", null);
    expect(await screen.findByText("Import failed")).toBeTruthy();
    expect(screen.queryByText("Nothing to import")).toBeNull();
  });
});
