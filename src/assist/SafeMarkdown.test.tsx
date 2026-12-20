// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SafeMarkdown } from "./SafeMarkdown";

// Rendered into a real DOM, because the question is what ends up in it: which
// elements exist, where links point, and that hostile text stays text.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

function render(text: string): HTMLElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(createElement(SafeMarkdown, { text })));
  return host;
}

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

describe("SafeMarkdown", () => {
  it("splits paragraphs on blank lines and keeps line breaks inside them", () => {
    const el = render("Hej!\nDu kan avboka i appen.\n\nHa en fin dag.");
    const paragraphs = el.querySelectorAll("p");
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0].querySelectorAll("br")).toHaveLength(1);
    expect(paragraphs[0].textContent).toBe("Hej!Du kan avboka i appen.");
    expect(paragraphs[1].textContent).toBe("Ha en fin dag.");
  });

  it("reads CRLF line endings the same", () => {
    const el = render("Ett\r\nTvå\r\n\r\nTre");
    expect(el.querySelectorAll("p")).toHaveLength(2);
    expect(el.querySelectorAll("br")).toHaveLength(1);
  });

  it("renders bold", () => {
    const el = render("Det är **gratis** att avboka.");
    expect(el.querySelector("strong")?.textContent).toBe("gratis");
    expect(el.textContent).toBe("Det är gratis att avboka.");
  });

  it("renders - and * bullet lines as one list", () => {
    const el = render("Så här gör du:\n- Logga in\n* Välj resa\n- Klicka **Avboka**\nKlart.");
    const items = el.querySelectorAll("ul > li");
    expect(el.querySelectorAll("ul")).toHaveLength(1);
    expect(Array.from(items, (li) => li.textContent)).toEqual([
      "Logga in",
      "Välj resa",
      "Klicka Avboka",
    ]);
    expect(items[2].querySelector("strong")).not.toBeNull();
    expect(el.querySelectorAll("p")).toHaveLength(2);
  });

  it("renders http(s) links that open in a new tab without an opener", () => {
    const el = render("Läs mer på [sj.se](https://www.sj.se/avboka) eller [här](http://127.0.0.1:8790/x).");
    const links = el.querySelectorAll("a");
    expect(links).toHaveLength(2);
    expect(links[0].getAttribute("href")).toBe("https://www.sj.se/avboka");
    expect(links[0].textContent).toBe("sj.se");
    expect(links[0].getAttribute("target")).toBe("_blank");
    expect(links[0].getAttribute("rel")).toBe("noopener noreferrer");
    expect(links[1].getAttribute("href")).toBe("http://127.0.0.1:8790/x");
  });

  it("links bare https URLs, leaving the sentence's punctuation outside", () => {
    const el = render("Se https://www.sj.se/avboka. Eller https://www.sj.se/?a=1&b=2");
    const links = el.querySelectorAll("a");
    expect(Array.from(links, (a) => a.getAttribute("href"))).toEqual([
      "https://www.sj.se/avboka",
      "https://www.sj.se/?a=1&b=2",
    ]);
    expect(links[0].getAttribute("rel")).toBe("noopener noreferrer");
    expect(el.textContent).toBe("Se https://www.sj.se/avboka. Eller https://www.sj.se/?a=1&b=2");
  });

  it("links inside bold", () => {
    const el = render("**Se [villkoren](https://www.sj.se/villkor)**");
    expect(el.querySelector("strong a")?.getAttribute("href")).toBe("https://www.sj.se/villkor");
  });

  it("renders <script> and <img onerror> as text", () => {
    const text = '<script>alert(1)</script> and <img src=x onerror="alert(2)">';
    const el = render(text);
    expect(el.querySelector("script")).toBeNull();
    expect(el.querySelector("img")).toBeNull();
    expect(el.textContent).toBe(text);
  });

  it("renders javascript: and data: links as text", () => {
    const el = render(
      "[klicka](javascript:alert(1)) [bild](data:text/html;base64,PHNjcmlwdD4=) [JS](JAVASCRIPT:alert(1)) [rel](/relative) [x](vbscript:msgbox)"
    );
    expect(el.querySelector("a")).toBeNull();
    expect(el.textContent).toContain("klicka");
    expect(el.textContent).toContain("bild");
    expect(el.innerHTML).not.toMatch(/href/i);
  });

  it("does not link a bare non-https scheme", () => {
    const el = render("javascript:alert(1) data:text/html,hi http://example.com");
    expect(el.querySelector("a")).toBeNull();
  });

  it("does not throw on nested or unclosed markers, and keeps the text", () => {
    for (const text of [
      "**",
      "****",
      "**open bold",
      "a **b **c** d** e",
      "***triple***",
      "[unclosed](https://x",
      "[no url]",
      "[](https://www.sj.se)",
      "[a [b](https://www.sj.se)](https://www.sj.se)",
      "- ",
      "-",
      "* **",
      "https://",
      "https://.",
      "\n\n\n",
      "",
    ]) {
      expect(() => render(text)).not.toThrow();
      act(() => root?.unmount());
      host?.remove();
      root = null;
    }
    const el = render("**open bold and [unclosed](https://x");
    expect(el.textContent).toBe("**open bold and [unclosed](https://x");
    expect(el.querySelector("strong")).toBeNull();
  });

  it("uses no raw HTML anywhere", () => {
    const el = render("<b>not bold</b> **bold**");
    expect(el.querySelectorAll("b")).toHaveLength(0);
    expect(el.querySelectorAll("strong")).toHaveLength(1);
    expect(el.textContent).toBe("<b>not bold</b> bold");
  });
});
