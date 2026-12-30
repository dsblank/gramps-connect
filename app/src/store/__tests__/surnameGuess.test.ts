import { beforeEach, describe, expect, it, vi } from "vitest";

const settings = vi.hoisted(() => ({ surnames: "father" }));
const people = vi.hoisted(() => ({ byHandle: {} as Record<string, unknown> }));
vi.mock("../../auth/auth", () => ({ getToken: async () => "token" }));
vi.mock("../displaySettings", () => ({ loadDisplaySettings: async () => ({ name: settings }), getDisplaySettings: () => ({ name: settings }) }));
vi.mock("../objectsApi", () => ({ fetchPlainObject: vi.fn(async (_t: string, _v: unknown, handle: string) => people.byHandle[handle]) }));
vi.mock("../views", () => ({ PERSON_VIEW: {} }));

const { childName, loadChildName, loadParentName, parentName, withStartingName } = await import("../surnameGuess");
const { fetchPlainObject } = await import("../objectsApi");

const surname = (text: string, more = {}) => ({ surname: text, primary: false, prefix: "", origintype: "", ...more });
const person = (...surname_list: ReturnType<typeof surname>[]) => ({ primary_name: { first_name: "X", surname_list, group_as: "", famnick: "" } });
const names = (n: { surname_list: { surname?: string }[] } | null) => n && n.surname_list.map((s) => s.surname);
const primaries = (n: { surname_list: { primary?: boolean }[] } | null) => n!.surname_list.map((s) => s.primary);

const garcia = person(surname("García", { primary: true }), surname("López"));
const ruiz = person(surname("Ruiz", { primary: true }), surname("Vega"));

describe("a new child's surname", () => {
  it("is the father's, prefix and all", () => {
    const name = childName("father", person(surname("Berg", { primary: true, prefix: "van den" })), ruiz);
    expect(name!.surname_list).toEqual([expect.objectContaining({ surname: "Berg", prefix: "van den", primary: true })]);
  });

  it("isn't the mother's when there's no father, unless combined", () => {
    expect(childName("father", null, ruiz)).toBeNull();
    expect(names(childName("combined", null, ruiz))).toEqual(["Ruiz", "Vega"]);
  });

  it("combines the first of each, the father's primary", () => {
    const name = childName("combined", garcia, ruiz);
    expect(names(name)).toEqual(["García", "Ruiz"]);
    expect(primaries(name)).toEqual([true, false]);
  });

  it("leaves out a patronymic, by name or number", () => {
    for (const origintype of ["Patronymic", { value: 5 }, { value: 6 }]) {
      const father = person(surname("Jensen", { primary: true, origintype }), surname("Friis"));
      const name = childName("father", father as never, null);
      expect(names(name)).toEqual(["Friis"]);
      expect(primaries(name)).toEqual([true]);
    }
  });

  it("is left empty for None", () => {
    expect(childName("none", garcia, ruiz)).toBeNull();
  });
});

describe("a new parent's surname", () => {
  it("is the child's for a father, and never guessed for a mother", () => {
    expect(names(parentName("father", "father", garcia))).toEqual(["García", "López"]);
    expect(parentName("father", "mother", garcia)).toBeNull();
  });

  it("is the first or last of the child's when combined, and primary", () => {
    expect(names(parentName("combined", "father", garcia))).toEqual(["García"]);
    const mother = parentName("combined", "mother", garcia);
    expect(names(mother)).toEqual(["López"]);
    expect(primaries(mother)).toEqual([true]);
  });
});

describe("looking the relatives up", () => {
  beforeEach(() => {
    settings.surnames = "father";
    vi.mocked(fetchPlainObject).mockClear();
    people.byHandle = { dad: garcia, mum: ruiz, baby: person(surname("")), tom: garcia };
  });

  it("goes past a child with no surname", async () => {
    expect(names(await loadParentName("father", ["baby", "tom"]))).toEqual(["García", "López"]);
  });

  it("asks for nothing when the setting is None", async () => {
    settings.surnames = "none";
    expect(await loadChildName({ father: "dad", mother: "mum" })).toBeNull();
    expect(await loadParentName("father", ["tom"])).toBeNull();
    expect(fetchPlainObject).not.toHaveBeenCalled();
  });

  it("uses a parent who isn't saved yet", async () => {
    expect(names(await loadChildName({ father: "new" }, async () => ruiz))).toEqual(["Ruiz", "Vega"]);
  });
});

it("doesn't replace a surname typed before the guess came", () => {
  const start = childName("father", garcia, null)!;
  expect(withStartingName({ first_name: "Ana", surname_list: [{ surname: "Mora" }] }, start)).toEqual({ first_name: "Ana", surname_list: [{ surname: "Mora" }] });
  expect(withStartingName({ first_name: "Ana", surname_list: [{ surname: "" }] }, start)).toMatchObject({ first_name: "Ana", surname_list: [{ surname: "García" }, { surname: "López" }] });
});
