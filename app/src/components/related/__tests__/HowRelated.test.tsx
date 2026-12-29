// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen } from "../../../testUtils/renderWithProviders";

const home = vi.hoisted(() => ({ handle: null as string | null, linked: null as string | null }));
vi.mock("../../../store/homePersonPreference", () => ({
  getHomePersonHandle: () => home.handle,
  setHomePersonHandle: (handle: string) => { home.handle = handle; },
  loadLinkedPerson: async () => { home.handle ??= home.linked; },
}));
vi.mock("../RelationshipBetween", () => ({
  RelationshipBetween: ({ from, to, chart }: { from: string; to: string; chart: string }) => <div>{`${from}->${to} ${chart}`}</div>,
}));
vi.mock("../../RecordPicker", () => ({
  RecordPicker: ({ onPick }: { onPick: (item: { handle: string }) => void }) => <button onClick={() => onPick({ handle: "ME" })}>me</button>,
}));

import { HowRelated } from "../HowRelated";

describe("HowRelated", () => {
  beforeEach(() => {
    home.handle = null;
    home.linked = null;
  });

  it("shows the chart from the Home person", () => {
    home.handle = "H";
    renderWithProviders(<HowRelated handle="X" revision={0} />);
    expect(screen.getByText("H->X always")).toBeInTheDocument();
  });

  it("asks who the reader is, then shows the chart", async () => {
    const user = userEvent.setup();
    renderWithProviders(<HowRelated handle="X" revision={0} />);
    await user.click(await screen.findByRole("button", { name: "Which person is you?" }));
    await user.click(await screen.findByText("me"));
    expect(await screen.findByText("ME->X always")).toBeInTheDocument();
  });

  it("doesn't ask someone whose account is linked to a person", async () => {
    home.linked = "L";
    renderWithProviders(<HowRelated handle="X" revision={0} />);
    expect(await screen.findByText("L->X always")).toBeInTheDocument();
    expect(screen.queryByText("Which person is you?")).toBeNull();
  });
});
