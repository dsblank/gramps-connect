// @vitest-environment jsdom
import { expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { PasswordField } from "../PasswordField";

it("shows and hides the password by mouse or keyboard", () => {
  render(<MantineProvider><PasswordField label="Password" defaultValue="secret" /></MantineProvider>);
  const input = screen.getByLabelText("Password");
  const button = screen.getByRole("button", { name: "Show password" });
  expect(button).toHaveAttribute("tabindex", "0");
  expect(input).toHaveAttribute("type", "password");
  fireEvent.mouseDown(button);
  expect(input).toHaveAttribute("type", "text");
  fireEvent.keyDown(button, { key: "Enter" });
  expect(input).toHaveAttribute("type", "password");
  fireEvent.keyDown(button, { key: " " });
  expect(input).toHaveAttribute("type", "text");
});
