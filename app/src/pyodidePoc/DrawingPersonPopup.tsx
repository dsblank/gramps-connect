// The app's own popup for a person clicked in a Gramplet's Cairo drawing,
// shown when the Gramplet doesn't handle the click itself (html(markup,
// key=...) in pyodideWorker.ts). Same contents as the Contextual Family
// Trees addon's own popover: the recorded birth, marriages and death, with
// places, then Edit person and Make this person the root (selecting them,
// which a Gramplet that follows the selection redraws for).
import { useEffect, useRef, useState } from "react";
import { Button, CloseButton, Group, Loader, Paper, Stack, Text } from "@mantine/core";
import { getToken } from "../auth/auth";
import { API_BASE } from "../config";
import { apiFetch } from "../store/apiFetch";
import { useDraftStackContext } from "../store/draftStackContext";
import { getI18nSnapshot, t } from "../i18n/i18n";

interface EventProfile {
  date?: string;
  place?: string;
}
interface PersonProfile {
  handle?: string;
  gramps_id?: string;
  name_display?: string;
  name_given?: string;
  name_surname?: string;
  birth?: EventProfile;
  death?: EventProfile;
  families?: { father?: PersonProfile; mother?: PersonProfile; marriage?: EventProfile }[];
}

function displayName(p: PersonProfile | undefined): string {
  if (!p) return "";
  return p.name_display || [p.name_given, p.name_surname].filter(Boolean).join(" ") || p.gramps_id || "";
}

function lines(...values: (string | undefined)[]): string {
  return values.filter(Boolean).join("\n");
}

/** The server's dates in the UI language, as on the detail panel. */
function popupLocale(): string {
  const { lang } = getI18nSnapshot();
  return lang.length <= 5 ? `&locale=${encodeURIComponent(lang)}` : "";
}

export interface PersonPopupAt {
  handle: string;
  href: string;
  x: number;
  y: number;
}

export function DrawingPersonPopup({ at, onClose }: { at: PersonPopupAt; onClose: () => void }) {
  const [profile, setProfile] = useState<PersonProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const draftStack = useDraftStackContext();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    setProfile(null);
    setError(null);
    getToken()
      .then((token) =>
        apiFetch(`${API_BASE}/api/people/${encodeURIComponent(at.handle)}?profile=self,families${popupLocale()}`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
      )
      .then(async (res) => {
        if (!res.ok) throw new Error(res.statusText);
        const body = (await res.json()) as { profile?: PersonProfile };
        if (!cancelled) setProfile(body.profile ?? {});
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [at.handle]);

  // Closes on a click anywhere else, or Escape, as the addon's popover does.
  useEffect(() => {
    function onDown(event: MouseEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) onClose();
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const marriages = (profile?.families ?? []).filter((f) => f.marriage?.date || f.marriage?.place || f.father || f.mother);
  const section = (title: string, body: string) =>
    body ? (
      <div>
        <Text size="sm" fw={600}>{title}</Text>
        <Text size="sm" style={{ whiteSpace: "pre-line" }}>{body}</Text>
      </div>
    ) : null;
  const birth = lines(profile?.birth?.date, profile?.birth?.place);
  const death = lines(profile?.death?.date, profile?.death?.place);

  return (
    <Paper
      ref={ref}
      withBorder
      shadow="md"
      p="sm"
      style={{ position: "absolute", left: at.x, top: at.y, width: 300, maxHeight: 420, overflowY: "auto", zIndex: 5 }}
    >
      {!profile && !error && <Loader size="sm" />}
      {error && <Text size="sm" c="red">{error}</Text>}
      {profile && (
        <Stack gap="xs">
          <Group justify="space-between" wrap="nowrap" gap="xs">
            <div>
              <Text size="sm" fw={600}>{displayName(profile)}</Text>
              <Text size="xs" c="dimmed">{profile.gramps_id}</Text>
            </div>
            <CloseButton size="sm" onClick={onClose} aria-label={t("Close person details")} />
          </Group>
          {section(t("Birth"), birth)}
          {marriages.length > 0 &&
            section(
              t("Marriage"),
              marriages
                .map((f) => lines(displayName(f.father?.handle === at.handle ? f.mother : f.father), f.marriage?.date, f.marriage?.place))
                .join("\n\n"),
            )}
          {section(t("Death"), death)}
          {!birth && !death && marriages.length === 0 && (
            <Text size="sm" c="dimmed">{t("No life events recorded.")}</Text>
          )}
          {draftStack && (
            <Button size="xs" variant="default" fullWidth onClick={() => { onClose(); draftStack.openEditDraft("person", at.handle); }}>
              {t("Edit person")}
            </Button>
          )}
          <Button size="xs" fullWidth onClick={() => { onClose(); window.location.hash = at.href; }}>
            {t("Make this person the root")}
          </Button>
        </Stack>
      )}
    </Paper>
  );
}
