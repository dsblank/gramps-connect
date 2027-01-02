// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen, waitFor } from "../../../testUtils/renderWithProviders";
import type { ObjectDetail } from "../../../store/objectDetail";
import { SOURCE_VIEW } from "../../../store/views";

const auth = vi.hoisted(() => ({ canEdit: true }));
vi.mock("../../../store/translationsApi", () => ({ fetchTranslations: async () => ({}) }));
vi.mock("../../../auth/auth", () => ({ getToken: async () => "tok", hasPermissions: () => auth.canEdit, getTreeId: () => null, getCurrentUsername: () => null }));
const shown = vi.hoisted(() => vi.fn());
vi.mock("@mantine/notifications", async (original) => ({ ...(await original<object>()), notifications: { show: shown } }));
const FILM = { _class: "SrcAttribute", type: "Film", value: "12", private: true };
const api = vi.hoisted(() => ({ calls: [] as { url: string; method: string; body: any }[], putStatus: 200, stored: [] as unknown[] }));
vi.mock("../../../store/apiFetch", () => ({
  apiFetch: async (url: string, init: RequestInit = {}) => {
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    api.calls.push({ url, method: init.method ?? "GET", body });
    if (url.includes("/types/default/")) return Response.json({ source_attribute_types: ["Unknown"] });
    if (url.includes("/types/custom/")) return Response.json({ source_attribute_types: ["Source type"] });
    if (url.includes("/query/")) return Response.json({ items: ["Original", "Derivative", "Original"].map((value, i) => ({ handle: `S${i}`, value })), next_after: null });
    if (init.method === "PUT") return api.putStatus === 200 ? Response.json([]) : Response.json({ error: { message: "No room" } }, { status: api.putStatus });
    return Response.json({ handle: "S1", title: "A book", attribute_list: api.stored });
  },
}));

import { setLanguage } from "../../../i18n/i18n";
import { forgetAttributeValues } from "../../../store/attributeValues";
import { AttributesSection } from "../sections/AttributesSection";
import { SimplePageContext } from "../SimplePageContext";
import { getConfirmDialogRequest, resolveConfirmDialog } from "../../../store/confirmDialog";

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
  api.stored = [FILM];
  shown.mockReset();
  onRefetch.mockReset();
  forgetAttributeValues();
});

describe("AttributesSection", () => {
  it("names Gramps' own types in the app's language, and custom ones as written", async () => {
    vi.stubGlobal("fetch", async (url: string) =>
      Response.json(String(url).includes("/app/") ? { "Father Age": "Âge du père", Film: "Pellicule" } : {}));
    await setLanguage("fr");
    try {
      show(detail([{ type: "Father Age", value: "31" }, { type: "Film", value: "12" }]));
      expect(screen.getByText("Âge du père:")).toBeTruthy();
      expect(screen.getByText("Film:")).toBeTruthy();
    } finally {
      await setLanguage("en");
      vi.unstubAllGlobals();
    }
  });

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

  it("removes just the one attribute, after asking", async () => {
    const shelf = { ...FILM, type: "Shelf", value: "$& 7" };
    api.stored = [FILM, shelf, FILM];
    const user = userEvent.setup();
    show(detail([shelf]));
    const remove = screen.getByRole("button", { name: "Remove Shelf" });
    await user.click(remove);
    expect(getConfirmDialogRequest()?.message).toBe("Remove Shelf: $& 7 from this source?");
    resolveConfirmDialog(false);
    await user.click(remove);
    expect(puts()).toHaveLength(0);
    resolveConfirmDialog(true);
    await waitFor(() => expect(onRefetch).toHaveBeenCalledOnce());
    expect(puts()).toHaveLength(1);
    expect(puts()[0].body).toMatchObject({ title: "A book", attribute_list: [FILM, FILM] });
  });

  it("removes one of two that are the same", async () => {
    api.stored = [FILM, FILM];
    const user = userEvent.setup();
    show(detail([FILM]));
    await user.click(screen.getByRole("button", { name: "Remove Film" }));
    resolveConfirmDialog(true);
    await waitFor(() => expect(onRefetch).toHaveBeenCalledOnce());
    expect(puts()[0].body.attribute_list).toEqual([FILM]);
  });

  it("removes nothing if the attribute has changed since it was shown", async () => {
    const user = userEvent.setup();
    show(detail([{ ...FILM, value: "11" }]));
    await user.click(screen.getByRole("button", { name: "Remove Film" }));
    resolveConfirmDialog(true);
    await waitFor(() => expect(shown).toHaveBeenCalledOnce());
    expect(shown.mock.calls[0][0].message).toMatch(/changed by someone else/);
    expect(puts()).toHaveLength(0);
  });

  it("has no remove button on Viewer mode's shorter page", () => {
    renderWithProviders(
      <SimplePageContext.Provider value={true}>
        <AttributesSection type="source" view={SOURCE_VIEW} detail={detail([FILM])} onNavigate={vi.fn()} />
      </SimplePageContext.Provider>
    );
    expect(screen.getByText("Film:")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove Film" })).toBeNull();
  });

  it("offers nothing to add or remove without edit rights", () => {
    auth.canEdit = false;
    const { unmount } = show();
    expect(screen.queryByText("Attributes")).toBeNull();
    unmount();
    show(detail([{ type: "Film", value: "12" }]));
    expect(screen.getByText("Film:")).toBeInTheDocument();
    // Only the section's own toggle.
    expect(screen.getAllByRole("button").map((b) => b.getAttribute("aria-expanded"))).toEqual(["true"]);
  });

  it("leaves out estimated birth and death dates, which are listed with the events", () => {
    show(detail([{ type: "Film", value: "12" }, { type: "birth_est_min", value: "2314945" }, { type: "death_est_max", value: "2351833" }]));
    expect(screen.getByText("Film:")).toBeInTheDocument();
    expect(screen.queryByText(/_est_/)).toBeNull();
  });
});
