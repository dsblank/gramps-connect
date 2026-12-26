// @vitest-environment jsdom
import { useState } from "react";
import { Checkbox, Radio, Switch } from "@mantine/core";
import { act, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders, screen } from "../../testUtils/renderWithProviders";

vi.mock("../../store/translationsApi", () => ({ fetchTranslations: async () => ({}), fetchLanguages: async () => [] }));
vi.hoisted(() => localStorage.setItem("gc.helpTranslate", "1"));

import { HelpTranslateHost, HelpTranslateToggle } from "../HelpTranslate";
import { setLanguage } from "../../i18n/i18n";

function Controls() {
  const [on, setOn] = useState(false);
  const [ticked, setTicked] = useState(false);
  const [picked, setPicked] = useState(false);
  return (
    <>
      <Switch label="Select time span" description="Years to show" checked={on} onChange={(e) => setOn(e.currentTarget.checked)} />
      <Checkbox label="Only living" checked={ticked} onChange={(e) => setTicked(e.currentTarget.checked)} />
      <Radio label="Newest first" checked={picked} onChange={(e) => setPicked(e.currentTarget.checked)} />
    </>
  );
}

describe("Help translate on switches, checkboxes and radio buttons", () => {
  beforeEach(async () => {
    vi.stubGlobal("fetch", async () => new Response("{}"));
    await setLanguage("da");
    renderWithProviders(<><Controls /><HelpTranslateToggle /><HelpTranslateHost /></>);
    // Whether it is on outlives the test.
    const translate = screen.getByRole("switch", { name: "Translate" }) as HTMLInputElement;
    if (!translate.checked) await act(async () => { fireEvent.click(translate); });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    // jsdom has none of its own.
    delete (document as { elementsFromPoint?: unknown }).elementsFromPoint;
  });

  it.each([
    ["switch", /Select time span/, "Select time span"],
    ["checkbox", /Only living/, "Only living"],
    ["radio", /Newest first/, "Newest first"],
  ])("a click on a %s offers its label and doesn't change it", async (role, name, label) => {
    const control = screen.getByRole(role, { name });
    fireEvent.click(control);
    const panel = await screen.findByRole("dialog");
    expect(panel).toHaveTextContent(label);
    expect(panel).toHaveTextContent("Your suggestion");
    expect(control).not.toBeChecked();
  });

  it("a click on a switch's slider does too", async () => {
    const control = screen.getByRole("switch", { name: /Select time span/ });
    fireEvent.click(document.querySelector(".mantine-Switch-thumb")!);
    expect(await screen.findByRole("dialog")).toHaveTextContent("Select time span");
    expect(control).not.toBeChecked();
  });

  it("offers a switch's description when that is under the pointer", async () => {
    const control = screen.getByRole("switch", { name: /Select time span/ });
    const description = screen.getByText("Years to show");
    document.elementsFromPoint = () => [control, description, document.body];
    fireEvent.click(control);
    const panel = await screen.findByRole("dialog");
    expect(panel).toHaveTextContent("Years to show");
    expect(panel).not.toHaveTextContent("Select time span");
  });

  it.each(["the switch", "its slider"])("the Translate switch still turns translating off: %s", async (part) => {
    const translate = screen.getByRole("switch", { name: "Translate" });
    const slider = translate.closest("label")!.querySelector(".mantine-Switch-thumb")!;
    await act(async () => {
      fireEvent.click(part === "its slider" ? slider : translate);
    });
    expect(translate).not.toBeChecked();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
