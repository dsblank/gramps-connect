import type { ComponentPropsWithoutRef } from "react";
import { UnstyledButton, type UnstyledButtonProps } from "@mantine/core";
import classes from "./CardButton.module.css";

/** A block of content that is one button, in the pale blue of the app's
 * light buttons (design-system/project/components/CardButton). Its text
 * keeps the text color, and nothing inside it is clickable by itself. Not
 * for a list where one choice is selected: there this blue marks the
 * selected one. */
export function CardButton(props: UnstyledButtonProps & Omit<ComponentPropsWithoutRef<"button">, keyof UnstyledButtonProps>) {
  return <UnstyledButton px={props.p ?? 10} py={props.p ?? 6} {...props} className={classes.card} />;
}
