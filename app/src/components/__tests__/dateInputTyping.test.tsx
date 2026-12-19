// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent } from "@testing-library/react";
import { renderWithProviders, screen } from "../../testUtils/renderWithProviders";
import { DateInput } from "../DateInput";

describe("DateInput typing", () => {
  // Clicking Save straight from the field blurs it only a few milliseconds
  // before the click: an editor must already have the date by then.
  it("passes the date on as it's typed, before the field loses focus", () => {
    const onChange = vi.fn();
    renderWithProviders(<DateInput id="d" label="Birth date" value={null} onChange={onChange} />);
    const input = screen.getByLabelText("Birth date");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "about 1985" } });
    const last = onChange.mock.lastCall?.[0];
    expect(last?.dateval?.[2]).toBe(1985);
    expect(last?.modifier).toBe(3); // about
  });

  it("clearing the field passes on no date", () => {
    const onChange = vi.fn();
    renderWithProviders(<DateInput id="d" label="Birth date" value={null} onChange={onChange} />);
    const input = screen.getByLabelText("Birth date");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "1850" } });
    fireEvent.change(input, { target: { value: "" } });
    expect(onChange.mock.lastCall?.[0]).toBeNull();
  });
});
