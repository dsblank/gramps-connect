import { describe, expect, it } from "vitest";
import { factLabel, factName, factsOf, factSuggestions, formatFact, parseFact, peopleLabel, sourceTypeOf, weakEvidence, withFact, withSourceType } from "../board/facts";
import { blank, grampsType, type GrampsRecord, type Records } from "../board/records";

const attr = (name: string, value: string, extra = {}) => ({ ...blank("SrcAttribute"), type: { _class: "SrcAttributeType", value: 0, string: name }, value, ...extra });
const citation = (...attribute_list: unknown[]) => blank<GrampsRecord>("Citation", { handle: "C1", attribute_list });

describe("a Fact attribute's value", () => {
  it("reads the words in any order and any case", () => {
    const fact = { name: "Birth date", people: [], information: "Secondary", evidence: "Direct", confidence: "Very Low" };
    expect(parseFact("Birth date; Secondary; Direct; Very Low")).toEqual(fact);
    expect(parseFact(" Birth date ;very low; direct;SECONDARY")).toEqual(fact);
    expect(parseFact("Burial place")).toEqual({ name: "Burial place", people: [], information: "", evidence: "", confidence: "" });
  });

  it("reads the labelled form", () => {
    expect(parseFact("Fact:Death,Information:Primary,Evidence:Direct")).toMatchObject({ name: "Death", information: "Primary", evidence: "Direct" });
    expect(parseFact("Fact: Parents (I1, I2), Evidence: Indirect")).toMatchObject({ name: "Parents", people: ["I1", "I2"], evidence: "Indirect" });
  });

  it("reads who it's about, but not other words in brackets", () => {
    expect(parseFact("Parents (I0012, I0013); Direct")).toMatchObject({ name: "Parents", people: ["I0012", "I0013"], evidence: "Direct" });
    expect(parseFact("Birth place (as remembered)")).toMatchObject({ name: "Birth place (as remembered)", people: [] });
  });

  it("keeps parts it doesn't know, and a second word of the same kind", () => {
    expect(formatFact(parseFact("Age; about 40; Primary; Secondary"))).toBe("Age; about 40; Secondary; Primary");
  });

  it("writes back what it read", () => {
    for (const v of ["Birth date", "Birth date; Primary", "Parents (I0012, I0013); Secondary; Direct; Low", "Residence, Ohio; Negative"]) expect(formatFact(parseFact(v))).toBe(v);
  });
});

describe("facts on a citation", () => {
  const c = citation(attr("URL", "x"), attr("Fact", "Death date; Primary", { private: true }), attr("Fact", "Birth date"));

  it("changes, adds and removes one, leaving the rest alone", () => {
    const facts = factsOf(c);
    expect(facts.map((f) => [f.index, f.fact.name])).toEqual([[1, "Death date"], [2, "Birth date"]]);
    const changed = withFact(c.attribute_list, 1, { ...facts[0].fact, evidence: "Direct" });
    expect(changed[1]).toEqual(attr("Fact", "Death date; Primary; Direct", { private: true }));
    expect(changed[0]).toEqual(attr("URL", "x"));
    expect(withFact(c.attribute_list, 1, null)).toEqual([attr("URL", "x"), attr("Fact", "Birth date")]);
    expect(withFact(undefined, null, parseFact("Age"))).toEqual([attr("Fact", "Age")]);
  });

  it("sets and clears the source type", () => {
    expect(sourceTypeOf(citation(attr("Source type", " original ")))).toBe("Original");
    expect(sourceTypeOf(citation(attr("Source type", "Transcript")))).toBe("Transcript");
    const set = withSourceType(c.attribute_list, "Derivative");
    expect(set[3]).toEqual(attr("Source type", "Derivative"));
    expect(withSourceType(set, "Authored")[3]).toEqual(attr("Source type", "Authored"));
    expect(withSourceType(set, "")).toEqual(c.attribute_list);
  });
});

describe("fact names", () => {
  it("stores a known fact by its own name, anything else as typed", () => {
    expect(factName(" birth DATE ")).toBe("Birth date");
    expect(factName("Eye colour")).toBe("Eye colour");
    expect(factLabel("Census place")).toBe("Census place");
  });

  it("offers the events the citation is tied to first, oldest first", () => {
    const records: Records = {
      E0: blank<GrampsRecord>("Event", { handle: "E0", type: grampsType("EventType", "CENSUS"), citation_list: ["C1"] }),
      E1: blank<GrampsRecord>("Event", { handle: "E1", type: grampsType("EventType", "DEATH"), date: { sortval: 200 }, citation_list: ["C1"] }),
      E3: blank<GrampsRecord>("Event", { handle: "E3", type: grampsType("EventType", "BIRTH"), date: { sortval: 100 }, citation_list: ["C1"] }),
      E2: blank<GrampsRecord>("Event", { handle: "E2", type: grampsType("EventType", "CENSUS"), citation_list: ["C2"] }),
    };
    const { tied, other } = factSuggestions("C1", records);
    expect(tied).toEqual(["Birth date", "Birth place", "Death date", "Death place", "Census date", "Census place"]);
    expect(other).toContain("Burial date");
    expect(other).not.toContain("Death date");
  });

  it("names people it knows and shows the ID of one it doesn't", () => {
    const records: Records = { P1: blank<GrampsRecord>("Person", { handle: "P1", gramps_id: "I1", primary_name: { first_name: "Ann", surname_list: [{ surname: "Lee", primary: true }] } }) };
    expect(peopleLabel(parseFact("Parents (I1, I2)"), records)).toBe("Ann Lee, I2");
  });
});

describe("better evidence to look for", () => {
  function born(...citations: string[][]) {
    const records: Records = {
      E1: blank<GrampsRecord>("Event", { handle: "E1", type: grampsType("EventType", "BIRTH"), citation_list: citations.map((_, i) => `C${i}`) }),
      P1: blank<GrampsRecord>("Person", { handle: "P1", gramps_id: "I1", event_ref_list: [{ ref: "E1" }] }),
    };
    citations.forEach((facts, i) => {
      records[`C${i}`] = blank<GrampsRecord>("Citation", { handle: `C${i}`, attribute_list: facts.map((f) => attr("Fact", f)) });
    });
    return records;
  }
  const gaps = (...citations: string[][]) => {
    const records = born(...citations);
    return weakEvidence(records.E1, records);
  };

  it("asks when everything on a date or place is secondary, or none of it direct", () => {
    expect(gaps(["Birth date; Secondary; Direct"])).toEqual(["first-hand information on the date"]);
    expect(gaps(["Birth place; Primary; Indirect"], ["Birth place; Negative"])).toEqual(["direct evidence for the place"]);
  });

  it("doesn't once one citation is better, or leaves it open", () => {
    expect(gaps(["Birth date; Secondary; Direct"], ["Birth date; Primary; Direct"])).toEqual([]);
    expect(gaps(["Birth date; Secondary; Direct"], ["Birth date"])).toEqual([]);
    expect(gaps(["Death date; Secondary"])).toEqual([]);
    expect(gaps([])).toEqual([]);
  });

  it("leaves out facts about someone else", () => {
    expect(gaps(["Birth date (I2); Primary", "Birth date (I1); Secondary"])).toEqual(["first-hand information on the date"]);
    expect(gaps(["Birth date (I2); Secondary"])).toEqual([]);
  });

  it("says nothing while one of the event's citations isn't loaded", () => {
    const { C1: _notLoaded, ...records } = born(["Birth date; Secondary"], []);
    expect(weakEvidence(records.E1, records)).toEqual([]);
  });
});
