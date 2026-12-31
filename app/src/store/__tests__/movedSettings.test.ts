// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";

vi.mock("../../auth/auth", () => ({
  getToken: vi.fn(async () => "tok"),
  getCurrentUsername: vi.fn(() => "me"),
  hasPermissions: vi.fn(() => true),
}));
vi.mock("../displaySettings", () => ({ fetchTreeConfig: vi.fn(), putTreeConfig: vi.fn(async () => undefined) }));

import { hasPermissions } from "../../auth/auth";
import { fetchTreeConfig, putTreeConfig } from "../displaySettings";
import { exportLocalSettings } from "../localSettings";
import { fetchMovedSettings, removeMovedSettings } from "../movedSettings";

const KEY = "gramps-connect:colorScheme";

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(KEY, "dark");
  vi.mocked(hasPermissions).mockReturnValue(true);
});

const waitingFor = (username: string) =>
  vi.mocked(fetchTreeConfig).mockResolvedValue({ display: { version: 1 }, movedSettings: { username, file: exportLocalSettings() } });

it("finds the settings waiting for this person", async () => {
  waitingFor("me");
  expect(await fetchMovedSettings()).toEqual({ [KEY]: "dark" });
});

it("leaves someone else's alone", async () => {
  waitingFor("another");
  expect(await fetchMovedSettings()).toBeNull();
  waitingFor("me");
  vi.mocked(hasPermissions).mockReturnValue(false);
  expect(await fetchMovedSettings()).toBeNull();
});

it("takes out only its own entry", async () => {
  waitingFor("me");
  await removeMovedSettings();
  expect(putTreeConfig).toHaveBeenCalledWith("tok", { display: { version: 1 } });
});
