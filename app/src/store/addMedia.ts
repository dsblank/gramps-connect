// Creating new Media objects from local files -- shared by the global
// drop-anywhere handler (hooks/useMediaDrop.ts), MenuBar's "Add > Add
// media…" and the Media list's own "Add media" button (AddButton.tsx).
import { notifications } from "@mantine/notifications";
import { getToken } from "../auth/auth";
import { uploadMediaFile } from "./jobsApi";
import { prepareImageUploads } from "./imageResize";
import { getViewStore } from "./registry";
import { getMediaUploadFolder } from "./mediaListMode";
import { recordPick } from "./recentPicks";
import { t } from "../i18n/i18n";

/** Uploads each file as a new Media object, one at a time, into `folder`
 * (by default the Media folders view's open folder, if it's showing --
 * mediaListMode.ts's getMediaUploadFolder), returning the
 * handles of those that succeeded. Large images are first offered a resize
 * (imageResize.ts); cancelling that uploads nothing. A failed file gets its
 * own red toast and doesn't stop the rest. */
export async function uploadMediaFiles(files: File[], folder = getMediaUploadFolder() ?? ""): Promise<string[]> {
  const prepared = await prepareImageUploads(files);
  if (!prepared) return [];
  const token = await getToken();
  const uploaded: string[] = [];
  for (const file of prepared) {
    try {
      const handle = await uploadMediaFile(token, file, { folder });
      // Offered first in a Media picker's "Recent" (recentPicks.ts), ready
      // to attach without a search.
      recordPick("media", handle);
      uploaded.push(handle);
    } catch (err: any) {
      notifications.show({ color: "red", title: t("Media upload failed"), message: err.message ?? String(err) });
    }
  }
  return uploaded;
}

/** "File"/"3 files" -- the start of every "... added" toast title. */
export function addedFilesTitle(count: number): string {
  return count > 1 ? t("{count} files added").replace("{count}", String(count)) : t("File added");
}

/** Uploads files as new, unattached Media -- the same result as dropping
 * them with nothing open or selected to attach them to. */
export async function addMediaFiles(files: File[]): Promise<void> {
  const folder = getMediaUploadFolder() ?? "";
  const uploaded = await uploadMediaFiles(files, folder);
  if (uploaded.length === 0) return;
  getViewStore("media").requeryDebounced();
  notifications.show({ color: "green", title: addedFilesTitle(uploaded.length), message: addedToMessage(folder) });
}

/** Where added files went, for the "... added" toast. */
export function addedToMessage(folder: string): string {
  return folder
    ? t("Added to the folder {folder}").replace("{folder}", folder.split("/").join(" / "))
    : t("Added to the Media list");
}

/** Opens the browser's file picker (several files allowed) and passes
 * whatever is chosen to `onFiles` -- not called at all if nothing is. Call
 * it straight from a click handler: browsers only open a picker in response
 * to a user gesture. The input is attached to the document while the
 * picker is open (as Mantine's FileButton does), since some embedded
 * webviews ignore a click on a detached one. `accept` is the input's own
 * attribute, e.g. mapFileMime.ts's MAP_FILE_ACCEPT. `multiple` false allows
 * only one file (e.g. a comparison's second image). */
export function openFilePicker(onFiles: (files: File[]) => void, accept?: string, multiple = true): void {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = multiple;
  if (accept) input.accept = accept;
  input.style.display = "none";
  const cleanup = () => input.remove();
  input.addEventListener("change", () => {
    const files = Array.from(input.files ?? []);
    cleanup();
    if (files.length > 0) onFiles(files);
  });
  input.addEventListener("cancel", cleanup);
  document.body.appendChild(input);
  input.click();
}

/** The file picker, adding whatever is chosen via addMediaFiles. */
export function pickAndAddMedia(): void {
  openFilePicker((files) => void addMediaFiles(files));
}
