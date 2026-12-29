import { createContext, useContext } from "react";

/** True inside a record's page while it shows Viewer mode's shorter form
 * (RelatedPanel.tsx): its rows then leave out the small buttons that unlink
 * a record or change how it's linked. "Show more" brings them back. */
export const SimplePageContext = createContext(false);

export function useSimplePage(): boolean {
  return useContext(SimplePageContext);
}
