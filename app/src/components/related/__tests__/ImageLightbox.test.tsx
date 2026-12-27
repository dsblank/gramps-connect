// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, renderWithProviders, screen, waitFor } from "../../../testUtils/renderWithProviders";

const zoom = vi.hoisted(() => ({ scale: 1, panBy: vi.fn() }));
const fetchFile = vi.hoisted(() => vi.fn(async (path: string) => `blob:${path}`));

vi.mock("../../../auth/auth", async (original) => ({
  ...(await original<object>()),
  getToken: async () => "token",
  hasPermissions: () => true,
}));
vi.mock("../../../store/authedFetch", () => ({ fetchAuthedBlobUrl: fetchFile }));
vi.mock("../../../store/objectDetail", async (original) => ({
  ...(await original<object>()),
  fetchObjectExtended: async () => null,
}));
vi.mock("../../../pyodidePoc/grampletCommit", () => ({ canChangeData: () => true }));
// jsdom has no layout, so the zoom library is stood in for by its scale.
vi.mock("react-zoom-pan-pinch", async () => {
  const { forwardRef, useImperativeHandle } = await import("react");
  return {
    TransformWrapper: forwardRef(({ children }: { children: (c: unknown) => React.ReactNode }, ref) => {
      const controls = { state: zoom, panBy: zoom.panBy, resetTransform: vi.fn(), zoomToPoint: vi.fn() };
      useImperativeHandle(ref, () => controls);
      return <>{children(controls)}</>;
    }),
    TransformComponent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  };
});

import { ImageLightbox } from "../ImageLightbox";
import { lightboxHandles } from "../mediaPreviewKind";

const shown = (handle: string) =>
  waitFor(() => expect(document.querySelector("img")?.getAttribute("src")).toBe(`blob:/api/media/${handle}/file`));

function open(handle: string, gallery?: string[]) {
  return renderWithProviders(<ImageLightbox opened onClose={() => {}} handle={handle} gallery={gallery} />);
}

beforeEach(() => {
  URL.revokeObjectURL = vi.fn();
  zoom.scale = 1;
  zoom.panBy.mockClear();
});

describe("ImageLightbox Previous/Next", () => {
  it("goes through the set and wraps at both ends", async () => {
    open("B", ["A", "B", "C"]);
    await shown("B");
    expect(screen.getByText("2 / 3")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Next"));
    await shown("C");
    fireEvent.click(screen.getByLabelText("Next"));
    await shown("A");
    expect(screen.getByText("1 / 3")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Previous"));
    await shown("C");
  });

  it("uses the arrow keys while fitted, and pans with them once zoomed in", async () => {
    open("A", ["A", "B"]);
    await shown("A");
    fireEvent.keyDown(window, { key: "ArrowRight" });
    await shown("B");
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    await shown("A");
    zoom.scale = 2;
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(zoom.panBy).toHaveBeenCalledWith(-100, 0);
    expect(screen.getByText("1 / 2")).toBeTruthy();
  });

  it("opens ready to mark people when asked to", async () => {
    renderWithProviders(<ImageLightbox opened onClose={() => {}} handle="A" identify />);
    await shown("A");
    expect(screen.getByLabelText("Identify someone in this image").getAttribute("aria-pressed")).toBe("true");
  });

  it("offers nothing for a photo on its own, even one attached twice", async () => {
    open("A", ["A", "A"]);
    await shown("A");
    expect(screen.queryByLabelText("Next")).toBeNull();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    await shown("A");
  });

  it("stays on the photo while identifying someone in it", async () => {
    open("A", ["A", "B"]);
    await shown("A");
    fireEvent.click(screen.getByLabelText("Identify someone in this image"));
    expect(screen.queryByLabelText("Next")).toBeNull();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    await shown("A");
  });

  it("starts from the photo clicked each time it opens", async () => {
    const view = open("A", ["A", "B"]);
    await shown("A");
    fireEvent.click(screen.getByLabelText("Next"));
    await shown("B");
    const at = (opened: boolean) => <ImageLightbox opened={opened} onClose={() => {}} handle="A" gallery={["A", "B"]} />;
    view.rerender(at(false));
    view.rerender(at(true));
    await shown("A");
  });
});

it("lightboxHandles keeps the photos, in order", () => {
  expect(lightboxHandles([
    { handle: "1", mime: "image/jpeg" }, { handle: "2", mime: "application/pdf" },
    { handle: "3", mime: "image/svg+xml" }, { handle: "4", mime: "image/png" }, { handle: "5" },
  ])).toEqual(["1", "4"]);
});
