import { describe, expect, it } from "vitest";
import { entryDescription, entryName, grampletDescription, grampletName } from "../grampletText";

const translations = {
  de: { name: "Inseln", description: "Personen ohne Verbindung" },
  en: { name: "Islands", description: "People with no connection" },
};

describe("Gramplet names and descriptions in the app's language", () => {
  it("shows a Store entry in the language it has, else in English", () => {
    const entry = { name: "Islands", description: "People with no connection", translations };
    expect(entryName(entry, "de")).toBe("Inseln");
    expect(entryDescription(entry, "de_AT")).toBe("Personen ohne Verbindung");
    expect(entryName(entry, "fr")).toBe("Islands");
    expect(entryName({ name: "Islands" }, "de")).toBe("Islands");
  });

  it("translates an installed Gramplet only while it keeps the Store's own name", () => {
    expect(grampletName({ label: "Islands", translations }, "de")).toBe("Inseln");
    expect(grampletName({ label: "My islands", translations }, "de")).toBe("My islands");
    expect(grampletDescription({ description: "People with no connection", translations }, "de")).toBe("Personen ohne Verbindung");
    expect(grampletDescription({ description: "Edited", translations }, "de")).toBe("Edited");
    expect(grampletName({ label: "Islands" }, "de")).toBe("Islands");
  });
});
