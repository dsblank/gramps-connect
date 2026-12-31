// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen } from "../../../testUtils/renderWithProviders";
import { isSettingKey, sectionOpenKey, STORAGE_KEYS } from "../../../store/storageKeys";
import { SectionShell } from "../sections/shared";
import { useSection } from "../useSection";

function Demo({ list, name = "notes", items = 2 as number | boolean, defaultOpen }: {
  list: string; name?: string; items?: number | boolean; defaultOpen?: boolean;
}) {
  const section = useSection(list, name, defaultOpen);
  return (
    <SectionShell
      label={list}
      {...section.shell(items)}
      action={<button onClick={section.show}>add to {list}</button>}
      dialogs={<p>{list} dialog</p>}
    >
      <p>{list} body</p>
    </SectionShell>
  );
}

const toggle = (list: string) => screen.getByRole("button", { name: new RegExp(`^${list}`) });

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("useSection", () => {
  it("remembers each list's choice on its own", async () => {
    const user = userEvent.setup();
    const { unmount } = renderWithProviders(<><Demo list="person" /><Demo list="family" /></>);
    await user.click(toggle("person"));
    expect(screen.queryByText("person body")).toBeNull();
    expect(screen.getByText("family body")).toBeInTheDocument();
    unmount();

    renderWithProviders(<><Demo list="person" /><Demo list="family" /></>);
    expect(toggle("person")).toHaveAttribute("aria-expanded", "false");
    expect(toggle("family")).toHaveAttribute("aria-expanded", "true");
    expect(isSettingKey(sectionOpenKey("person", "notes"))).toBe(true);
  });

  it("follows the list when the same pane moves to another one", () => {
    localStorage.setItem(sectionOpenKey("family", "notes"), "0");
    const { rerender } = renderWithProviders(<Demo list="person" />);
    expect(screen.getByText("person body")).toBeInTheDocument();
    rerender(<Demo list="family" />);
    expect(screen.queryByText("family body")).toBeNull();
  });

  it("starts from the choice remembered for all lists together", async () => {
    localStorage.setItem(STORAGE_KEYS.citationsSectionOpen, "1");
    const user = userEvent.setup();
    renderWithProviders(<><Demo list="person" name="citations" defaultOpen={false} /><Demo list="event" name="citations" defaultOpen={false} /></>);
    expect(screen.getByText("event body")).toBeInTheDocument();
    await user.click(toggle("person"));
    expect(screen.queryByText("person body")).toBeNull();
    expect(screen.getByText("event body")).toBeInTheDocument();
  });

  it("keeps its dialogs while closed, and opens when something is added", async () => {
    localStorage.setItem(sectionOpenKey("person", "notes"), "0");
    const user = userEvent.setup();
    renderWithProviders(<Demo list="person" />);
    expect(screen.getByText("person dialog")).toBeInTheDocument();
    expect(screen.queryByText("person body")).toBeNull();
    await user.click(screen.getByRole("button", { name: "add to person" }));
    expect(screen.getByText("person body")).toBeInTheDocument();
  });

  it("has nothing to toggle when empty", () => {
    renderWithProviders(<Demo list="person" items={0} />);
    expect(screen.queryByRole("button", { name: /^person/ })).toBeNull();
  });

  it("still opens and closes when the browser refuses to store it", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    const user = userEvent.setup();
    renderWithProviders(<Demo list="place" />);
    await user.click(toggle("place"));
    expect(screen.queryByText("place body")).toBeNull();
  });
});
