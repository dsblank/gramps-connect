// @vitest-environment jsdom
import { fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { factsOf, formatFact, sourceTypeOf, withFact, withSourceType, parseFact } from "../../../store/board/facts";
import { blank, grampsType, type GrampsRecord, type Records } from "../../../store/board/records";
import { renderWithProviders, screen, waitFor } from "../../../testUtils/renderWithProviders";
import { FactsSection, SourceTypeField } from "../FactsSection";

// jsdom has no scrollIntoView; Mantine calls it when an option is highlighted.
Element.prototype.scrollIntoView = vi.fn();

const facts = (r: GrampsRecord) => factsOf(r).map((f) => formatFact(f.fact));

/** The section over a citation that keeps what it's told, as the board does. */
function show(start: string[] = [], readOnly = false) {
  const saved = vi.fn();
  let latest: GrampsRecord;
  function Host() {
    const [record, setRecord] = useState(() =>
      blank<GrampsRecord>("Citation", { handle: "C1", attribute_list: start.reduce<unknown[]>((l, f) => withFact(l, null, parseFact(f)), []) }));
    latest = record;
    const records: Records = {
      C1: record,
      E1: blank<GrampsRecord>("Event", { handle: "E1", type: grampsType("EventType", "DEATH"), citation_list: ["C1"] }),
      P1: blank<GrampsRecord>("Person", { handle: "P1", gramps_id: "I1", primary_name: { first_name: "Ann", surname_list: [{ surname: "Lee", primary: true }] } }),
    };
    return <FactsSection record={record} records={records} readOnly={readOnly} onAttributes={(attribute_list) => { saved(); setRecord({ ...record, attribute_list }); }} />;
  }
  renderWithProviders(<Host />);
  return { now: () => facts(latest), saved };
}

describe("What it says", () => {
  it("asks who had died, by the citation's date, and says when a doubtful one isn't used", async () => {
    const { now } = show(["Deceased"]);
    expect(screen.getByText("Give the citation a date, to say by when they had died.")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Who is it about?" })).toBeTruthy();
    expect(screen.queryByText(/Not used for estimated dates/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More about Deceased" }));
    fireEvent.click(await screen.findByText("Low"));
    expect(now()).toEqual(["Deceased; Low"]);
    expect(screen.getByText(/Not used for estimated dates/)).toBeTruthy();
  });
  it("adds a typed fact, then says what kind it is and clears it again", async () => {
    const { now } = show();
    const box = screen.getByRole("textbox", { name: "Add a fact" }) as HTMLInputElement;
    fireEvent.change(box, { target: { value: "birth date" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(now()).toEqual(["Birth date"]);
    await waitFor(() => expect(box.value).toBe(""));
    fireEvent.click(screen.getByRole("button", { name: "Secondary" }));
    fireEvent.click(screen.getByRole("button", { name: "Direct" }));
    expect(now()).toEqual(["Birth date; Secondary; Direct"]);
    fireEvent.click(screen.getByRole("button", { name: "Secondary" }));
    expect(now()).toEqual(["Birth date; Direct"]);
  });

  it("offers the facts of its events, and adds a picked one once", async () => {
    const { now, saved } = show();
    const box = screen.getByRole("textbox", { name: "Add a fact" }) as HTMLInputElement;
    fireEvent.focus(box);
    fireEvent.click(box);
    expect(await screen.findByText("From its events")).toBeTruthy();
    fireEvent.click(screen.getByText("Death place"));
    expect(now()).toEqual(["Death place"]);
    expect(saved).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(box.value).toBe(""));
  });

  it("closes the list once a typed fact is added", async () => {
    const { now } = show();
    const box = screen.getByRole("textbox", { name: "Add a fact" }) as HTMLInputElement;
    fireEvent.click(box);
    await screen.findByText("From its events");
    fireEvent.change(box, { target: { value: "Eye colour; primary" } });
    fireEvent.keyDown(box, { key: "Enter", code: "Enter" });
    expect(now()).toEqual(["Eye colour; Primary"]);
    await waitFor(() => expect(box.value).toBe(""));
    expect(box.hasAttribute("data-expanded")).toBe(false);
    fireEvent.click(box);
    expect(box.hasAttribute("data-expanded")).toBe(true);
  });

  it("adds a highlighted option once with Enter", async () => {
    const { now, saved } = show();
    const box = screen.getByRole("textbox", { name: "Add a fact" });
    fireEvent.click(box);
    await screen.findByText("From its events");
    fireEvent.keyDown(box, { key: "ArrowDown", code: "ArrowDown" });
    fireEvent.keyDown(box, { key: "Enter", code: "Enter" });
    expect(now()).toEqual(["Death date"]);
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it("sets a confidence and removes a fact from its menu", async () => {
    const { now } = show(["Death date; Primary", "Age"]);
    fireEvent.click(screen.getByLabelText("More about Death date"));
    fireEvent.click(await screen.findByText("Low"));
    expect(now()).toEqual(["Death date; Primary; Low", "Age"]);
    fireEvent.click(screen.getByLabelText("More about Death date"));
    fireEvent.click(await screen.findByText("Remove"));
    expect(now()).toEqual(["Age"]);
  });

  it("names who a fact is about, and offers nothing to change when view only", () => {
    show(["Parents (I1); Direct"], true);
    expect(screen.getByText(/Ann Lee/)).toBeTruthy();
    expect(screen.queryByLabelText("Add a fact")).toBeNull();
    expect((screen.getByRole("button", { name: "Direct" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("Source type", () => {
  it("shows a citation what its source says, and sets its own", async () => {
    const source = blank<GrampsRecord>("Source", { handle: "S1", attribute_list: withSourceType([], "Original") });
    const citation = blank<GrampsRecord>("Citation", { handle: "C1", source_handle: "S1" });
    const onAttributes = vi.fn();
    renderWithProviders(<SourceTypeField record={citation} records={{ S1: source, C1: citation }} onAttributes={onAttributes} />);
    const box = screen.getByPlaceholderText("Original, from its source");
    fireEvent.click(box);
    fireEvent.click(await screen.findByText("Derivative"));
    expect(sourceTypeOf({ ...citation, attribute_list: onAttributes.mock.calls[0][0] })).toBe("Derivative");
  });
});
