import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "./panel/themes.css";
import { Panel } from "./panel/Panel";
import { extensionBackend } from "./panel/extension/backend";
import { chromePlatform } from "./panel/extension/chromePlatform";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Panel backend={extensionBackend} platform={chromePlatform} />
  </StrictMode>
);
