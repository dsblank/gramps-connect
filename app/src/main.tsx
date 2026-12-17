import "./store/runStorageMigration";
import { HelpTranslateHost } from "./components/HelpTranslate";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@mantine/core/styles.css";
import "@mantine/notifications/styles.css";
import "./design/tokens.css";
import { localStorageColorSchemeManager, MantineProvider } from "@mantine/core";
import { Notifications } from "@mantine/notifications";
import { cssVariablesResolver, theme } from "./theme";
import { App } from "./App";
import { STORAGE_KEYS } from "./store/storageKeys";
import { captureGrampsWebLink } from "./grampsWebLinks";

// Before the app reads the location: a Gramps Web link ("/media/O0123").
captureGrampsWebLink();

const colorSchemeManager = localStorageColorSchemeManager({ key: STORAGE_KEYS.colorScheme });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MantineProvider theme={theme} cssVariablesResolver={cssVariablesResolver} defaultColorScheme="auto" colorSchemeManager={colorSchemeManager}>
      <Notifications />
      <App />
      <HelpTranslateHost />
    </MantineProvider>
  </StrictMode>
);
