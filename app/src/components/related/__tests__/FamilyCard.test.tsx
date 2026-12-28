// @vitest-environment jsdom
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../../testUtils/renderWithProviders";
import { CurrentPageContext } from "../CurrentPageContext";
import { FamilyCard } from "../sections/shared";

const props = { handle: "F1", label: "George & Mary", members: [{ handle: "C1", label: "Albert" }] };

describe("FamilyCard", () => {
  it("is one button for the whole family, opening the family", () => {
    const onNavigate = vi.fn();
    renderWithProviders(<FamilyCard {...props} onNavigate={onNavigate} />);
    expect(screen.getAllByRole("button")).toHaveLength(1);
    fireEvent.click(screen.getByText("Albert"));
    expect(onNavigate).toHaveBeenCalledWith("family", "F1", undefined, undefined);
  });

  it("keeps − outside the button", () => {
    const onNavigate = vi.fn();
    const onRemove = vi.fn();
    renderWithProviders(<FamilyCard {...props} onNavigate={onNavigate} onRemove={onRemove} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(onRemove).toHaveBeenCalled();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("isn't a button for the family already open", () => {
    renderWithProviders(
      <CurrentPageContext.Provider value={{ type: "family", handles: ["F1"] }}>
        <FamilyCard {...props} onNavigate={() => {}} />
      </CurrentPageContext.Provider>,
    );
    expect(screen.queryByRole("button")).toBeNull();
  });
});
