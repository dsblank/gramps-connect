import { useEffect, useSyncExternalStore } from "react";
import { Alert, Anchor, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { hasPermissions } from "../auth/auth";
import { fetchMoveStatus, getHosted, hostedTreeUrl, removeHostedBanner, subscribeHosted } from "../store/treeMoves";
import { t } from "../i18n/i18n";

/** At the top of Home in the desktop app, once the tree has been moved to a
 * host: this copy still works, but it's no longer the one others see. */
export function HostedBanner() {
  const hosted = useSyncExternalStore(subscribeHosted, getHosted);

  useEffect(() => {
    fetchMoveStatus().catch(() => {});
  }, []);

  if (!hosted) return null;
  return (
    <Alert
      mb="md"
      variant="light"
      withCloseButton={hasPermissions("AddTree")}
      closeButtonLabel={t("Remove this message")}
      onClose={() => {
        removeHostedBanner().catch((err) => notifications.show({ color: "red", message: err.message ?? String(err) }));
      }}
    >
      <Text size="sm">
        {t("This family tree is now hosted at:")}{" "}
        <Anchor size="sm" href={hostedTreeUrl(hosted)} target="_blank" rel="noopener noreferrer">
          {hosted.host}
        </Anchor>
      </Text>
      <Text size="sm">{t("Changes you make here don't reach the hosted tree.")}</Text>
    </Alert>
  );
}
