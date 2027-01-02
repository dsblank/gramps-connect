import { Anchor, Group, Image, Modal, Stack, Text, Title } from "@mantine/core";
import { API_BASE, SUPPORT_URL } from "../config";
import { getCurrentUsername } from "../auth/auth";
import logo from "../assets/icons/gramps-connect-logo.svg";
import { t } from "../i18n/i18n";
import { tNodes } from "../i18n/tNodes";

interface AboutDialogProps {
  opened: boolean;
  onClose: () => void;
}

/** Help > About: what this is, in one paragraph, plus who and what it's
 * currently talking to.
 *
 * Only the two facts a reader can't get from the window itself: which
 * account they're signed in as, and which server that is. Version numbers
 * are deliberately elsewhere (Help > System Information) -- one line here
 * would tempt someone into reporting a bug with the frontend version and
 * nothing else, which is the least useful third of that block. */
export function AboutDialog({ opened, onClose }: AboutDialogProps) {
  // API_BASE is "" for a same-origin deployment (see config.ts), where the
  // page's own address is the honest answer.
  const server = API_BASE || window.location.origin;
  const username = getCurrentUsername();

  return (
    <Modal opened={opened} onClose={onClose} title={t("_About")}>
      <Stack gap="md">
        <Group gap="sm" wrap="nowrap">
          <Image src={logo} alt="" w={48} h={48} />
          <Stack gap={0}>
            <Title order={4}>{t("Gramps Connect")}</Title>
            <Text size="sm" c="dimmed">
              {t("Version {version}").replace("{version}", __APP_VERSION__)}
            </Text>
          </Stack>
        </Group>

        <Text size="sm">
          {tNodes(
            "A way to browse a {gramps} family tree in your browser, together with other people, built to stay quick on very large trees. {overview} for what it is trying to do differently.",
            {
              gramps: (
                <Anchor href="https://gramps-project.org/" target="_blank" rel="noreferrer">
                  {t("Gramps")}
                </Anchor>
              ),
              overview: (
                <Anchor href="https://github.com/dsblank/gramps-connect/wiki/Overview" target="_blank" rel="noreferrer">
                  {t("Read the overview")}
                </Anchor>
              ),
            },
          )}
        </Text>

        <Text size="sm">
          {t("As with any genealogy software, keep regular backups of your tree.")}
        </Text>

        <Stack gap={2}>
          {/* null on the sign-in page, which opens this dialog too. */}
          {username && (
            <Text size="sm">
              <b>{t("Signed in as:")}</b> {username}
            </Text>
          )}
          <Text size="sm" style={{ overflowWrap: "anywhere" }}>
            <b>{t("Server:")}</b> {server}
          </Text>
        </Stack>

        <Text size="sm" c="dimmed">
          {tNodes(
            "Free software under the AGPL-3.0-or-later licence. Source, issues and discussion: {github}. If it's useful to you, {support}.",
            {
              github: (
                <Anchor href="https://github.com/dsblank/gramps-connect" target="_blank" rel="noreferrer">
                  github.com/dsblank/gramps-connect
                </Anchor>
              ),
              support: (
                <Anchor href={SUPPORT_URL} target="_blank" rel="noreferrer">
                  {t("you can support its development")}
                </Anchor>
              ),
            },
          )}
        </Text>
      </Stack>
    </Modal>
  );
}
