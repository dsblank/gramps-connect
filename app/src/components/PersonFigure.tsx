import personSvg from "../assets/icons/gramps-person.svg?raw";
import { GENDER_LABEL } from "../charts/genderColors";
import { t } from "../i18n/i18n";
import classes from "./CardList.module.css";

/** The blues of the person icon's shirt: its middle, its edge, its outline. */
const SHIRT = ["#3b74bc", "#2d5990", "#204a87"];

/** The shirt by Gramps gender (0 female, 1 male, 2 unknown, 3 other): the
 * icon's own blue for male, terracotta for female, purple for other and grey
 * for unknown. Not the charts' colors (genderColors.ts): a whole pink shirt
 * says more than the thin bar on a chart's box. */
const SHIRTS: Record<number, string[]> = {
  0: ["#b06a4f", "#8c4f38", "#6e3a27"],
  1: SHIRT,
  2: ["#9a9c98", "#74767a", "#555753"],
  3: ["#9a6fa5", "#75507b", "#5c3566"],
};

const dressed = (shirt: string[]) =>
  `data:image/svg+xml,${encodeURIComponent(SHIRT.reduce((svg, color, i) => svg.split(color).join(shirt[i]), personSvg))}`;
const ICONS = Object.fromEntries(Object.entries(SHIRTS).map(([gender, shirt]) => [gender, dressed(shirt)]));

/** Stands in for the photo of someone who has none: the person icon, its
 * shirt's color by gender, with the gender as its label and tooltip. */
export function PersonFigure({ gender }: { gender: number }) {
  const known = gender in ICONS ? gender : 2;
  const label = t(GENDER_LABEL[known]);
  return <img className={classes.figure} src={ICONS[known]} alt={label} title={label} />;
}
