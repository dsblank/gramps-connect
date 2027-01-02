// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, renderWithProviders, screen, waitFor, within } from "../../../testUtils/renderWithProviders";

const zoom = vi.hoisted(() => ({ scale: 1, panBy: vi.fn() }));
const fetchImage = vi.hoisted(() => vi.fn(async (handle: string) => ({ blob: { handle } as unknown as Blob, converted: false })));
const download = vi.hoisted(() => vi.fn(async () => "name"));

vi.mock("../../../auth/auth", async (original) => ({
  ...(await original<object>()),
  getToken: async () => "token",
  hasPermissions: () => true,
}));
vi.mock("../../../store/viewableImage", () => ({ fetchViewableImage: fetchImage }));
vi.mock("../../../store/mediaDownload", () => ({ downloadMediaFile: download }));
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

import { extractRegions, ImageLightbox } from "../ImageLightbox";
import { lightboxHandles } from "../mediaPreviewKind";

const shown = (handle: string) =>
  waitFor(() => expect(document.querySelector("img")?.getAttribute("src")).toBe(`blob:${handle}`));

function open(handle: string, gallery?: string[]) {
  return renderWithProviders(<ImageLightbox opened onClose={() => {}} handle={handle} gallery={gallery} />);
}

beforeEach(() => {
  URL.createObjectURL = vi.fn((blob) => `blob:${(blob as unknown as { handle: string }).handle}`);
  URL.revokeObjectURL = vi.fn();
  download.mockClear();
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

describe("an image the browser can't draw", () => {
  it("downloads the stored file, not the converted copy on screen", async () => {
    fetchImage.mockResolvedValueOnce({ blob: { handle: "A" } as unknown as Blob, converted: true });
    open("A");
    await shown("A");
    fireEvent.click(screen.getByLabelText("Download"));
    await waitFor(() => expect(download).toHaveBeenCalledWith("A", { blobUrl: undefined, fileName: undefined }));
  });

  it("says so, and still offers the download", async () => {
    open("A");
    await shown("A");
    fireEvent.error(document.querySelector("img")!);
    expect(screen.getByText("Couldn't load this file")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Download"));
    await waitFor(() => expect(download).toHaveBeenCalledWith("A", { blobUrl: undefined, fileName: undefined }));
  });

  it("says why when the file can't be fetched", async () => {
    fetchImage.mockRejectedValueOnce(new Error("Media file not found"));
    open("A");
    expect(await screen.findByText("Media file not found")).toBeTruthy();
  });
});

describe("a box already there", () => {
  const anna = { type: "person", handle: "anna", label: "Anna Berg", rect: [10, 10, 40, 40] };
  const show = () => {
    const onChangeBox = vi.fn();
    const onAdd = vi.fn();
    renderWithProviders(<ImageLightbox opened onClose={() => {}} handle="A" identify faces={{ regions: [anna], onAdd, onDate: vi.fn(), onChangeBox, isOn: () => undefined, onAddTo: vi.fn() }} />);
    return { onChangeBox, onAdd };
  };
  // The image box measures 100 by 100, so pixels are percents.
  const drag = (from: [number, number], to: [number, number], on?: Element) => {
    const img = document.querySelector("img")!;
    img.parentElement!.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100 }) as DOMRect;
    Element.prototype.setPointerCapture ??= () => {};
    const at = ([clientX, clientY]: [number, number]) => ({ clientX, clientY, pointerId: 1 });
    // jsdom's pointer events carry no position.
    for (const [type, p] of [["pointerdown", from], ["pointermove", to], ["pointerup", to]] as const) fireEvent(on && type === "pointerdown" ? on : img, new MouseEvent(type, { bubbles: true, ...at(p) }));
  };

  const inList = () => within(screen.getByRole("group", { name: "In this image" })).getByRole("button", { name: "Anna Berg" });

  it("is taken away, with or without the image", async () => {
    const { onChangeBox } = show();
    await shown("A");
    fireEvent.click(inList());
    fireEvent.click(screen.getByText("Remove the box"));
    expect(onChangeBox).toHaveBeenLastCalledWith(anna, "clear");
    fireEvent.click(inList());
    fireEvent.click(screen.getByText("Not in this image"));
    expect(onChangeBox).toHaveBeenLastCalledWith(anna, "detach");
  });

  it("is chosen with a click in the image, then moved, resized or drawn again, and saved", async () => {
    const { onChangeBox } = show();
    await shown("A");
    drag([20, 20], [20, 20]);
    fireEvent.click(await screen.findByText("Change the box"));
    const save = () => screen.getByText("Save").closest("button")!;
    expect(save().disabled).toBe(true);
    drag([20, 20], [30, 25]); // from inside: moves it
    drag([90, 90], [90, 90]); // a click elsewhere leaves it alone
    fireEvent.click(save());
    expect(onChangeBox).toHaveBeenLastCalledWith(anna, { rect: [20, 15, 50, 45] });

    drag([20, 20], [20, 20]);
    fireEvent.click(await screen.findByText("Change the box"));
    drag([0, 0], [60, 70], document.querySelector('[data-corner="se"]')!);
    fireEvent.click(save());
    expect(onChangeBox).toHaveBeenLastCalledWith(anna, { rect: [10, 10, 60, 70] });

    drag([20, 20], [20, 20]);
    fireEvent.click(await screen.findByText("Change the box"));
    drag([50, 50], [80, 90]); // from outside: a new one
    fireEvent.click(save());
    expect(onChangeBox).toHaveBeenLastCalledWith(anna, { rect: [50, 50, 80, 90] });
    expect(screen.queryByText("Who is this?")).toBeNull();
  });

  it("stays as it was on Cancel", async () => {
    const { onChangeBox } = show();
    await shown("A");
    drag([20, 20], [20, 20]);
    fireEvent.click(await screen.findByText("Change the box"));
    drag([20, 20], [30, 25]);
    fireEvent.click(screen.getByText("Cancel"));
    expect(onChangeBox).not.toHaveBeenCalled();
    expect(inList()).toBeTruthy();
  });
});

it("names someone without a surname with no comma", () => {
  const nicholas = { handle: "n", primary_name: { first_name: "Nicholas II", surname_list: [] }, media_list: [{ ref: "A", rect: [1, 1, 9, 9] }] };
  expect(extractRegions({ extended: { backlinks: { person: [nicholas] } } }, "A")[0].label).toBe("Nicholas II");
});

it("lightboxHandles keeps the photos, in order", () => {
  expect(lightboxHandles([
    { handle: "1", mime: "image/jpeg" }, { handle: "2", mime: "application/pdf" },
    { handle: "3", mime: "image/svg+xml" }, { handle: "4", mime: "image/png" }, { handle: "5" },
  ])).toEqual(["1", "4"]);
});
