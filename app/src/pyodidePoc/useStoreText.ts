// Keeps an installed Gramplet's name, description and help translated by
// the Store's current translations, not only those it was installed with,
// so a new translation needs no new version of the Gramplet.
import { useEffect, useState, useSyncExternalStore } from "react";
import { getI18nSnapshot, subscribe as subscribeI18n } from "../i18n/i18n";
import { isNewsCheckEnabled } from "../store/newsCheck";
import { fetchCatalog, fetchStoreReadme, type StoreReadme } from "./grampletStore";
import { getStoreEntries, subscribeStoreEntries } from "./grampletText";
import type { Gramplet } from "./types";

let loading: Promise<unknown> | null = null;

/** Fetches the Store's listing once per session, when one of `gramplets`
 * came from it and the app isn't in English, and re-renders the caller when
 * it arrives (grampletName() and grampletDescription() then use it). Not
 * when the daily news check, which also reads the listing, is off. */
export function useStoreText(gramplets: Pick<Gramplet, "sourceId">[]) {
  const { lang } = useSyncExternalStore(subscribeI18n, getI18nSnapshot);
  const entries = useSyncExternalStore(subscribeStoreEntries, getStoreEntries);
  const wanted = !lang.startsWith("en") && gramplets.some((g) => g.sourceId);
  useEffect(() => {
    if (!wanted || loading || getStoreEntries().size > 0 || !isNewsCheckEnabled()) return;
    // Offline or the Store is down: the saved translations stay, and the
    // next Gramplet shown tries again.
    loading = fetchCatalog().catch(() => { loading = null; });
  }, [wanted]);
  return entries;
}

/** `gramplet` with the Store's current translations of its help. They're
 * used only while its English help is still the Store's: one edited here,
 * or from before the Store's changed, keeps what it was saved with. */
export function useStoreHelp(gramplet: Gramplet, opened: boolean): Gramplet {
  const { lang } = useSyncExternalStore(subscribeI18n, getI18nSnapshot);
  const entries = useStoreText([gramplet]);
  const url = gramplet.sourceId ? entries.get(gramplet.sourceId)?.readmeUrl : undefined;
  const [help, setHelp] = useState<{ url: string; readme: StoreReadme } | null>(null);
  const wanted = opened && !lang.startsWith("en") && isNewsCheckEnabled() ? url : undefined;
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    fetchStoreReadme(wanted).then((readme) => { if (current && readme) setHelp({ url: wanted, readme }); });
    return () => { current = false; };
  }, [wanted]);
  if (!help || help.url !== url || help.readme.readme.trim() !== gramplet.readme?.trim()) return gramplet;
  return { ...gramplet, readmeTranslations: help.readme.readmeTranslations };
}
