// What History calls the changes that only store estimated dates, and how
// to tell those from someone's own edits. Pure module.
export const ESTIMATE_MESSAGE = "Estimate birth and death dates";
export const REMOVE_ESTIMATES_MESSAGE = "Remove estimated birth and death dates";
export const UPDATE_ESTIMATES_MESSAGE = "Update estimated birth and death dates";

const batchSuffix = / \((\d+) of (\d+)\)$/;
const MESSAGES = new Set([ESTIMATE_MESSAGE, REMOVE_ESTIMATES_MESSAGE, UPDATE_ESTIMATES_MESSAGE]);

/** A large run is saved as a series of changes. */
export const batchMessage = (message: string, batch: number, of: number) => (of > 1 ? `${message} (${batch} of ${of})` : message);

/** Whether a History entry only stored estimates, or undid that. */
export function isEstimateMessage(description: string | null | undefined): boolean {
  return MESSAGES.has((description ?? "").replace(/^((Undo|Redo): )+/, "").replace(batchSuffix, ""));
}

/** Which change of its series an entry is; 1 when it's on its own. */
export const batchOf = (description: string): number => Number(batchSuffix.exec(description)?.[1] ?? 1);
