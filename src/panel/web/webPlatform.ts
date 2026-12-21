// The web page: links, and a slim window to keep beside the other one. No
// Siebel and no chat to reach from here.

import mapUrl from "../../../public/tågkarta.pdf?url";
import type { Platform } from "../ports";
import { toAddress } from "../stored";

const SLIM_WIDTH = 420;
const SLIM_NAME = "sjwizard-slim";

/** New and empty, or taken to another site, whose address cannot be read from here. */
function isElsewhere(slim: Window): boolean {
  try {
    return slim.location.pathname !== window.location.pathname;
  } catch {
    return true;
  }
}

function openSlimWindow() {
  // availLeft and availTop are in every browser but not in the standard, and
  // say which of several screens the page is on.
  const { availWidth, availHeight, availLeft = 0, availTop = 0 } = window.screen as Screen & {
    availLeft?: number;
    availTop?: number;
  };
  const left = availLeft + availWidth - SLIM_WIDTH;
  // Without an address, a slim window that is already open stays as it is. With
  // one it would be loaded again, and lose what is being written in it.
  const slim = window.open(
    "",
    SLIM_NAME,
    `popup,width=${SLIM_WIDTH},height=${availHeight},left=${left},top=${availTop}`
  );
  if (!slim) return;
  if (isElsewhere(slim)) slim.location.href = window.location.href;
  slim.focus();
}

export const webPlatform: Platform = {
  kind: "web",
  openLink(url) {
    window.open(toAddress(url), "_blank", "noopener");
  },
  openMap() {
    window.open(mapUrl, "sjwizard-karta", "popup,width=1350,height=1000");
  },
  // Pointless in the slim window itself.
  ...(window.name !== SLIM_NAME && { openSlimWindow }),
  extensionUrl: "https://github.com/pgdn42/sjwizard/releases/latest",
};
