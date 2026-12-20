import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "../themes.css";
import { Panel } from "../Panel";
import { createBrowserBackend } from "./browserBackend";
import { webPlatform } from "./webPlatform";

const browserBackend = createBrowserBackend("web");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Panel backend={browserBackend} platform={webPlatform} />
  </StrictMode>
);
