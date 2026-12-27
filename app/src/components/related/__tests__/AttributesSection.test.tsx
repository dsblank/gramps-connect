// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen, waitFor } from "../../../testUtils/renderWithProviders";
import type { ObjectDetail } from "../../../store/objectDetail";
import { SOURCE_VIEW } from "../../../store/views";

const auth = vi.hoisted(() => ({ canEdit: true }));
vi.mock("../../../auth/auth", () => ({ getToken: async () => "tok", hasPermissions: () => auth.canEdit, getTreeId: () => null, getCurrentUsername: () => null }));
const api = vi.hoisted(() => ({ calls: [] as { url: string; method: string; body: any }[], putStatus: 200 }));
vi.mock("../../../store/apiFetch", () => ({
  apiFetch: async (url: string, init: RequestInit = {}) => {
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    api.calls.push({ url, method: init.method ?? "GET", body });
    if (url.includes("/types/default/")) return Response.json({ source_attribute_types: ["Unknown"] });
    if (url.includes("/types/custom/")) return Response.json({ source_attribute_types: ["Source type"] });
    if (url.includes("/query/")) return Response.json({ items: ["Original", "Derivative", "Original"].map((value, i) => ({ handle: `S${i}`, value })), next_after: null });
    if (init.method === "PUT") return api.putStatus === 200 ? Response.json([]) : Response.json({ error: { message: "No room" } }, { status: api.putStatus });
    return Response.json({ handle: "S1", title: "A book", attribute_list: [{ _class: "SrcAttribute", type: "Film", value: "12", private: true }] });
  },
}));

import { forgetAttributeValues } from "../../../store/attributeValues";
import { AttributesSection } from "../sections/AttributesSection";

const detail = (attribute_list: unknown[] = []) => ({ handle: "S1", attribute_list }) as unknown as ObjectDetail;
const onRefetch = vi.fn();
const show = (d = detail()) =>
  renderWithProviders(<AttributesSection type="source" view={SOURCE_VIEW} detail={d} onNavigate={vi.fn()} onRefetch={onRefetch} />);
const queries = () => api.calls.filter((c) => c.url.includes("/query/"));
const puts = () => api.calls.filter((c) => c.method === "PUT");

beforeEach(() => {
  auth.canEdit = true;
  api.calls = [];
  api.putStatus = 200;
  onRefetch.mockReset();
  forgetAttributeValues();
});

describe("AttributesSection", () => {
  it("adds an attribute, picking its type and a value already in use", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Add attribute" }));
    await user.click(await screen.findByRole("textbox", { name: "Type" }));
    await user.click(await screen.findByText("Source type"));
    expect(queries()).toHaveLength(0);

    await user.click(screen.getByRole("textbox", { name: "Value" }));
    await user.click(await screen.findByText("Original")); // listed once
    expect(queries()).toHaveLength(1);
    expect(queries()[0].body.where_expr).toContain('attribute_list["Source type"].value');

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onRefetch).toHaveBeenCalledOnce());
    expect(puts()).toHaveLength(1);
    expect(puts()[0].body).toMatchObject({
      title: "A book",
      attribute_list: [
        { type: "Film", value: "12", private: true },
        { _class: "SrcAttribute", type: "Source type", value: "Original", private: false },
      ],
    });
  });

  it("takes a new value, and keeps the form open when it can't be saved", async () => {
    api.putStatus = 500;
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Add attribute" }));
    await user.type(await screen.findByRole("textbox", { name: "Type" }), "Shelf");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.type(screen.getByRole("textbox", { name: "Value" }), "B 7{Enter}");
    expect(await screen.findByText("No room")).toBeInTheDocument();
    expect(puts()[0].body.attribute_list[1]).toMatchObject({ type: "Shelf", value: "B 7" });
    expect(screen.getByRole("textbox", { name: "Value" })).toHaveValue("B 7");
    expect(onRefetch).not.toHaveBeenCalled();
  });

  it("offers nothing to add without edit rights", () => {
    auth.canEdit = false;
    const { unmount } = show();
    expect(screen.queryByText("Attributes")).toBeNull();
    unmount();
    show(detail([{ type: "Film", value: "12" }]));
    expect(screen.getByText("Film:")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add attribute" })).toBeNull();
  });

  it("leaves out estimated birth and death dates, which are listed with the events", () => {
    show(detail([{ type: "Film", value: "12" }, { type: "birth_est_min", value: "2314945" }, { type: "death_est_max", value: "2351833" }]));
    expect(screen.getByText("Film:")).toBeInTheDocument();
    expect(screen.queryByText(/_est_/)).toBeNull();
  });
});
