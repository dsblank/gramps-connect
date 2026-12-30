// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen, waitFor } from "../../../testUtils/renderWithProviders";
import type { ObjectDetail } from "../../../store/objectDetail";
import { PERSON_VIEW } from "../../../store/views";

const role = vi.hoisted(() => ({ perms: [] as string[] }));
vi.mock("../../../auth/auth", () => ({
  getToken: async () => "tok",
  getTreeId: () => null,
  getCurrentUsername: () => "cara",
  hasPermissions: (...perms: string[]) => perms.every((p) => role.perms.includes(p)),
}));
vi.mock("../../../store/api", async (original) => ({
  ...(await original<typeof import("../../../store/api")>()),
  fetchPage: vi.fn(),
}));
vi.mock("../../../store/notesApi", () => ({ attachNoteToObject: vi.fn() }));
vi.mock("../../../store/topicsApi", async (original) => ({
  ...(await original<typeof import("../../../store/topicsApi")>()),
  createTopic: vi.fn(async () => "T9"),
  removeTopicAbout: vi.fn(),
}));

import { fetchPage } from "../../../store/api";
import { attachNoteToObject } from "../../../store/notesApi";
import { createTopic } from "../../../store/topicsApi";
import { bumpTopicActivity } from "../../../store/topicWindows";
import { DiscussButton } from "../DiscussButton";
import { NotesSection } from "../sections/NotesSection";

const CONTRIBUTOR = ["ViewPrivate", "AddObject"];
const detail = { handle: "P1", note_list: [], extended: { notes: [] }, primary_name: { first_name: "Ann", surname_list: [] } } as unknown as ObjectDetail;

function discussions(...specs: object[]) {
  const items = specs.map((spec, i) => ({ handle: `T${i}`, title: JSON.stringify(spec) }));
  vi.mocked(fetchPage).mockResolvedValue({ page: { items, next_after: null }, totalCount: null });
  bumpTopicActivity(); // what was read for the test before is out of date
}

beforeEach(() => {
  vi.clearAllMocks();
  discussions();
});

const button = () => screen.queryByRole("button", { name: /^Discuss/ });

async function start() {
  const user = userEvent.setup();
  await user.click(button()!);
  await user.click(await screen.findByRole("button", { name: "Create & open" }));
}

describe("DiscussButton", () => {
  it("lets a Contributor start a discussion that names the record, without changing the record", async () => {
    role.perms = CONTRIBUTOR;
    renderWithProviders(<DiscussButton view={PERSON_VIEW} detail={detail} onAttached={() => {}} />);
    await start();
    await waitFor(() => expect(createTopic).toHaveBeenCalled());
    expect(vi.mocked(createTopic).mock.calls[0][5]).toEqual([{ type: "person", handle: "P1" }]);
    expect(attachNoteToObject).not.toHaveBeenCalled();
  });

  it("still links an Editor's to the record itself", async () => {
    role.perms = [...CONTRIBUTOR, "EditObject"];
    renderWithProviders(<DiscussButton view={PERSON_VIEW} detail={detail} onAttached={() => {}} />);
    await start();
    await waitFor(() => expect(attachNoteToObject).toHaveBeenCalledWith("tok", PERSON_VIEW, "P1", "T9"));
    expect(vi.mocked(createTopic).mock.calls[0][5]).toBeUndefined();
  });

  it("isn't offered to a Member, until there's a discussion to read", async () => {
    role.perms = ["ViewPrivate"];
    discussions({ title: "Ann's birthplace", about: [{ type: "person", handle: "P1" }] });
    renderWithProviders(<DiscussButton view={PERSON_VIEW} detail={detail} onAttached={() => {}} />);
    expect(button()).toBeNull();
    await waitFor(() => expect(button()).not.toBeNull());
  });

  it("asks nothing for a Guest, who can't see discussions", () => {
    role.perms = [];
    renderWithProviders(<DiscussButton view={PERSON_VIEW} detail={detail} onAttached={() => {}} />);
    expect(fetchPage).not.toHaveBeenCalled();
  });
});

describe("a record's Discussions section", () => {
  it("lists the ones that name this record, and only those", async () => {
    role.perms = CONTRIBUTOR;
    discussions(
      { title: "Ann's birthplace", about: [{ type: "person", handle: "P1" }] },
      { title: "Someone else", about: [{ type: "person", handle: "P2" }] },
      { title: "Same handle, a family", about: [{ type: "family", handle: "P1" }] },
    );
    renderWithProviders(<NotesSection type="person" view={PERSON_VIEW} detail={detail} onNavigate={() => {}} />);
    expect(await screen.findByText(/Ann's birthplace/)).toBeInTheDocument();
    expect(screen.queryByText(/Someone else/)).toBeNull();
    expect(screen.queryByText(/a family/)).toBeNull();
  });
});
