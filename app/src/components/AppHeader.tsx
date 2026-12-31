import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Box, Group, Image, Title, Tooltip, UnstyledButton } from "@mantine/core";
import logo from "../assets/icons/gramps-connect-logo.svg";
import { t } from "../i18n/i18n";
import { AboutDialog } from "./AboutDialog";
import { HistoryNav } from "./HistoryNav";

/** AppShell needs the header's height as a number -- it's what Main, the
 * navbar and the aside are all offset by -- so the header can't just grow to
 * fit its content: one row, or two with the menus on their own. */
export const HEADER_ROW_HEIGHT = 56;
export const HEADER_TWO_ROW_HEIGHT = 96;

/** The same as AppShell's own padding ("md"): the tree's name starts where a
 * list's name does below it. */
const PADDING = 16;
const COLUMN_GAP = 20;
const BRAND_GAP = 10;
/** A longer tree name is cut short with "…" to keep everything on one row,
 * but never to less than this. */
const MIN_NAME_WIDTH = 160;

export interface HeaderWidths {
  header: number;
  /** The icon rail below, which the logo is centered over. */
  rail: number;
  /** The tree name in full, however much of it is showing. */
  name: number;
  history: number;
  menus: number;
  /** Search box, who's online, the account menu. */
  right: number;
}

/** Whether everything fits side by side. Every width is the same in both
 * layouts, so the answer can't flip back and forth. */
export function fitsOneRow(w: HeaderWidths): boolean {
  const brand = w.rail + PADDING + Math.min(w.name, MIN_NAME_WIDTH) + BRAND_GAP + w.history;
  return brand + COLUMN_GAP + w.menus + COLUMN_GAP + w.right + PADDING <= w.header;
}

interface AppHeaderProps {
  treeName: string | null;
  railWidth: number;
  twoRows: boolean;
  /** Told whenever the contents start or stop fitting on one row. How wide
   * they are depends on the language, the tree and who's signed in, so no
   * fixed window width can say (#424). */
  onFitsChange: (fits: boolean) => void;
  menus: ReactNode;
  right: ReactNode;
}

/** The top bar. The same elements in both layouts, only placed differently,
 * so a dialog opened from a menu stays open when the layout changes. */
export function AppHeader({ treeName, railWidth, twoRows, onFitsChange, menus, right }: AppHeaderProps) {
  const [aboutOpened, setAboutOpened] = useState(false);
  const headerRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLHeadingElement>(null);
  const historyRef = useRef<HTMLDivElement>(null);
  const menusRef = useRef<HTMLDivElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);
  // The product's own name only until there's a tree name to show.
  const name = treeName || t("Gramps Connect");

  useLayoutEffect(() => {
    const measure = () =>
      onFitsChange(
        fitsOneRow({
          header: headerRef.current!.offsetWidth,
          rail: railWidth,
          name: nameRef.current!.scrollWidth,
          history: historyRef.current!.offsetWidth,
          menus: menusRef.current!.offsetWidth,
          right: rightRef.current!.offsetWidth,
        }),
      );
    measure();
    const observer = new ResizeObserver(measure);
    for (const ref of [headerRef, nameRef, historyRef, menusRef, rightRef]) observer.observe(ref.current!);
    return () => observer.disconnect();
    // `name`: a new name that is also cut short doesn't resize anything.
  }, [name, railWidth, onFitsChange]);

  return (
    <>
      <Box
        ref={headerRef}
        h="100%"
        style={{
          display: "grid",
          alignItems: "center",
          paddingRight: PADDING,
          columnGap: COLUMN_GAP,
          ...(twoRows
            ? {
                gridTemplateColumns: "minmax(0, 1fr) max-content",
                gridTemplateRows: `${HEADER_ROW_HEIGHT}px minmax(0, 1fr)`,
                gridTemplateAreas: `"brand right" "menus menus"`,
              }
            : {
                gridTemplateColumns: "minmax(0, max-content) max-content minmax(max-content, 1fr)",
                gridTemplateRows: "minmax(0, 1fr)",
                gridTemplateAreas: `"brand menus right"`,
              }),
        }}
      >
        <Group gap={BRAND_GAP} wrap="nowrap" style={{ gridArea: "brand", minWidth: 0 }}>
          <Box w={railWidth} style={{ flex: "none", display: "flex", justifyContent: "center", marginRight: PADDING - BRAND_GAP }}>
            <Tooltip label={t("Gramps Connect")} openDelay={400}>
              <UnstyledButton
                onClick={() => setAboutOpened(true)}
                aria-label={t("About Gramps Connect")}
                style={{ flex: "none" }}
              >
                <Image src={logo} alt="" w={32} h={32} />
              </UnstyledButton>
            </Tooltip>
          </Box>
          <Title
            ref={nameRef}
            order={4}
            fw={600}
            title={name}
            style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
          >
            {name}
          </Title>
          <Box ref={historyRef} style={{ flex: "none" }}>
            <HistoryNav />
          </Box>
        </Group>
        {/* On a phone the menus outgrow even a row of their own, so that row
            scrolls sideways. */}
        <Box style={{ gridArea: "menus", minWidth: 0, paddingLeft: twoRows ? PADDING : 0, overflowX: twoRows ? "auto" : undefined }}>
          <Box ref={menusRef} w="max-content">
            {menus}
          </Box>
        </Box>
        <Group ref={rightRef} gap="xs" wrap="nowrap" style={{ gridArea: "right", justifySelf: "end" }}>
          {right}
        </Group>
      </Box>
      <AboutDialog opened={aboutOpened} onClose={() => setAboutOpened(false)} />
    </>
  );
}
