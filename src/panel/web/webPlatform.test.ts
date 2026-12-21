// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { webPlatform } from "./webPlatform";

const HERE = "/";
/** A window as window.open hands it back, with what it was sent to. */
function slimAt(pathname: string | null) {
  const sent: string[] = [];
  const location = {
    get pathname() {
      if (pathname === null) throw new DOMException("cross-origin", "SecurityError");
      return pathname;
    },
    set href(url: string) {
      sent.push(url);
    },
  };
  return { sent, window: { location, focus: vi.fn() } };
}

describe("the slim window", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ["new and empty", "blank", [window.location.href]],
    ["on another site", null, [window.location.href]],
    ["open already", HERE, []],
  ])("is loaded only when it has to be: %s", (_case, pathname, expected) => {
    const slim = slimAt(pathname);
    const open = vi.spyOn(window, "open").mockReturnValue(slim.window as unknown as Window);
    webPlatform.openSlimWindow!();
    expect(open.mock.calls[0].slice(0, 2)).toEqual(["", "sjwizard-slim"]);
    expect(slim.sent).toEqual(expected);
    expect(slim.window.focus).toHaveBeenCalledOnce();
  });

  it("is nothing to worry about when the browser refuses it", () => {
    vi.spyOn(window, "open").mockReturnValue(null);
    expect(() => webPlatform.openSlimWindow!()).not.toThrow();
  });
});
