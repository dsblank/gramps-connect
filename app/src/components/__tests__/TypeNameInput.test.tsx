// @vitest-environment jsdom
import { useState } from "react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen } from "../../testUtils/renderWithProviders";

vi.mock("../../auth/auth", () => ({ getToken: vi.fn(async () => "tok"), getTreeId: () => null, getCurrentUsername: () => null }));
vi.mock("../../store/translationsApi", () => ({ fetchTranslations: async () => ({}), fetchLanguages: async () => [] }));

import { setLanguage } from "../../i18n/i18n";
import { TypeNameInput } from "../GrampsTypeInput";

const OPTIONS = { builtIn: ["Country", "County", "Unknown"], custom: ["Land", "Sogn"] };

function Field({ start, onStored }: { start: string; onStored: (name: string) => void }) {
  const [value, setValue] = useState(start);
  return <TypeNameInput label="Type" options={OPTIONS} value={value} onChange={(v) => { setValue(v); onStored(v); }} />;
}

describe("TypeNameInput in Danish", () => {
  beforeAll(async () => {
    vi.stubGlobal("fetch", async (url: string) =>
      new Response(JSON.stringify(String(url).startsWith("/lang/gramps/") ? { Country: "Land", County: "Amt" } : {})));
    await setLanguage("da");
  });
  afterAll(async () => {
    await setLanguage("en");
    vi.unstubAllGlobals();
  });

  it("shows the built-in types translated and stores the English name", async () => {
    const stored = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<Field start="Country" onStored={stored} />);
    const input = screen.getByRole("textbox") as HTMLInputElement;
    expect(input.value).toBe("Land");
    await user.click(input);
    await user.click(await screen.findByText("Amt"));
    expect(stored).toHaveBeenLastCalledWith("County");
    expect(input.value).toBe("Amt");
  });

  it("keeps what is typed until the field is left", async () => {
    const stored = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<Field start="" onStored={stored} />);
    const input = screen.getByRole("textbox") as HTMLInputElement;
    await user.type(input, "county");
    expect(input.value).toBe("county");
    expect(stored).toHaveBeenLastCalledWith("County");
    await user.tab();
    expect(input.value).toBe("Amt");
  });

  it("doesn't change a tree's own type just by visiting the field", async () => {
    const stored = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<Field start="Land" onStored={stored} />);
    await user.click(screen.getByRole("textbox"));
    await user.tab();
    expect(stored).not.toHaveBeenCalled();
  });
});
