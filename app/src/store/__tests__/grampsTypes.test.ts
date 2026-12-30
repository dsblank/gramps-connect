import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../auth/auth", () => ({
  getToken: vi.fn().mockResolvedValue("test-token"),
  getTreeId: vi.fn().mockReturnValue(null),
  getCurrentUsername: vi.fn().mockReturnValue(null),
}));
vi.mock("../translationsApi", () => ({ fetchTranslations: async () => ({}), fetchLanguages: async () => [] }));

import { setLanguage } from "../../i18n/i18n";
import { typeChoices } from "../grampsTypes";

const options = { builtIn: ["Country", "County", "City", "Unknown"], custom: ["Cemetery", "Township"] };

describe("typeChoices", () => {
  it("stores a case or spacing variant as the existing spelling", () => {
    const { nameOf } = typeChoices(options);
    expect(nameOf("county")).toBe("County");
    expect(nameOf(" CITY ")).toBe("City");
    expect(nameOf("cemetery")).toBe("Cemetery");
  });

  it("leaves a genuinely new custom type, and blank, alone", () => {
    const { nameOf } = typeChoices(options);
    expect(nameOf("Plantation")).toBe("Plantation");
    expect(nameOf("Count")).toBe("Count");
    expect(nameOf("")).toBe("");
  });

  it("lists attribute types by name, Unknown last", () => {
    const builtIn = ["Caste", "Nickname", "Age", "_FSFTID", "Unknown"];
    expect(typeChoices({ builtIn, custom: [], alphabetical: true }).builtIn)
      .toEqual(["Age", "Caste", "FamilySearch ID", "Nickname", "Unknown"]);
  });
});

describe("typeChoices in another language", () => {
  beforeAll(async () => {
    const words = { Country: "Land", County: "Amt", District: "Distrito", Borough: "Distrito" };
    vi.stubGlobal("fetch", async (url: string) =>
      new Response(JSON.stringify(String(url).startsWith("/lang/gramps/") ? words : {})));
    await setLanguage("da");
  });
  afterAll(async () => {
    await setLanguage("en");
    vi.unstubAllGlobals();
  });

  it("sorts by the translated name", () => {
    expect(typeChoices({ ...options, alphabetical: true }).builtIn).toEqual(["Amt", "City", "Land", "Unknown"]);
  });

  it("shows translations and stores English", () => {
    const { builtIn, labelOf, nameOf } = typeChoices(options);
    expect(builtIn).toEqual(["Land", "Amt", "City", "Unknown"]);
    expect(labelOf("County")).toBe("Amt");
    expect(nameOf("amt")).toBe("County");
    expect(nameOf("County")).toBe("County");
  });

  it("never lists the same text twice", () => {
    const { builtIn, custom, nameOf } = typeChoices({ builtIn: ["Country", "District", "Borough"], custom: ["Land", "Sogn"] });
    expect(builtIn).toEqual(["Land", "Distrito", "Distrito (Borough)"]);
    expect(custom).toEqual(["Sogn"]);
    expect(nameOf("Distrito (Borough)")).toBe("Borough");
  });
});
