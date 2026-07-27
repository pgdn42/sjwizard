// SJ Wizard - local stand-in for the NICE CXone agent chat composer.
//
// The real target is a Lexical contenteditable inside CXone Agent Workspace,
// which is only reachable from the office. This page rebuilds the same
// substrate (vanilla Lexical) and the same shape (scrollable history + docked
// composer) so the ghost-text autocomplete can be developed at home, either
// through the extension (the cxone content script matches http://localhost/*)
// or standalone.
//
// The transcript the capture reads is a second stand-in on the same page, and
// lives in ./transcript.
//
// Nothing under src/content/ may be imported from here: this page loads the
// built content script by script tag, and sharing a module with it would make
// the bundler hoist that module into a chunk dist/assets/cxone.js would then
// have to import.

import {
  $createParagraphNode,
  $getRoot,
  createEditor,
  type LexicalEditor,
} from "lexical";
import { registerPlainText } from "@lexical/plain-text";
import { initTranscriptHarness } from "./transcript";
import "./harness.css";

type Substrate = "lexical" | "textarea";

type SjwHarness = {
  getComposerEl(): HTMLElement | null;
  remount(): void;
};

declare global {
  interface Window {
    __sjwHarness?: SjwHarness;
  }
}

// Attribute hints the content script looks for. The "strip hint attributes"
// checkbox removes exactly these, which is what forces the size-based
// discovery fallback.
const HINT_ATTRIBUTES: Record<Substrate, Record<string, string>> = {
  lexical: { "aria-label": "Message", "data-testid": "chat-editor" },
  textarea: {
    "aria-label": "Message (textarea)",
    "data-testid": "chat-editor-textarea",
  },
};

const AGENT_NAME = "Daniel (agent)";
const CUSTOMER_NAME = "Anna Lindqvist";

const SEED_MESSAGES: ReadonlyArray<{ from: "agent" | "customer"; text: string }> =
  [
    {
      from: "customer",
      text: "Hej! Mitt tåg 537 från Göteborg till Stockholm blev inställt i morse.",
    },
    { from: "agent", text: "Hej Anna! Tråkigt att höra, jag hjälper dig." },
    {
      from: "agent",
      text: "Kan du skicka ditt bokningsnummer så kikar jag på det?",
    },
    { from: "customer", text: "Det är W4B29KTQ." },
    {
      from: "agent",
      text: "Tack! Jag ser bokningen, avgång 07:12 Göteborg C till Stockholm C.",
    },
    {
      from: "customer",
      text: "Jag tog nästa avgång istället och kom fram 62 minuter för sent.",
    },
    {
      from: "agent",
      text: "Då har du rätt till ersättning för förseningen. Jag registrerar ärendet nu.",
    },
    {
      from: "customer",
      text: "Jag fick också ta taxi hem från stationen, den kostade 240 kr.",
    },
    {
      from: "agent",
      text: "Har du kvittot kvar? Merkostnader kan ersättas när du inte kunde ta dig hem på annat sätt.",
    },
    { from: "customer", text: "Ja, jag har kvittot i appen." },
    {
      from: "agent",
      text: "Perfekt, ladda upp det i formuläret så tittar vi på det tillsammans med förseningsersättningen.",
    },
    { from: "customer", text: "Hur lång tid brukar det ta?" },
    {
      from: "agent",
      text: "Normalt 5-10 arbetsdagar från att ärendet är komplett.",
    },
    { from: "customer", text: "Okej, tack! Och pengarna går tillbaka till kortet?" },
    {
      from: "agent",
      text: "Ja, ersättningen betalas tillbaka till samma kort som användes vid köpet.",
    },
  ];

const query = <T extends HTMLElement>(selector: string): T => {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`harness: missing element ${selector}`);
  return el;
};

const historyEl = query<HTMLDivElement>("#message-history");
const lexicalHost = query<HTMLDivElement>("#lexical-host");
const lexicalPlaceholder = query<HTMLDivElement>("#lexical-placeholder");
const textarea = query<HTMLTextAreaElement>("#composer-secondary");
const composerHint = query<HTMLParagraphElement>("#composer-hint");
const stripHintsToggle = query<HTMLInputElement>("#toggle-strip-hints");
const enterSendsToggle = query<HTMLInputElement>("#toggle-enter-sends");
const remountButton = query<HTMLButtonElement>("#btn-remount");
const standaloneControls = query<HTMLDivElement>("#standalone-controls");

// --- message history -------------------------------------------------------

const formatClock = (minutesSinceMidnight: number): string => {
  const hours = Math.floor(minutesSinceMidnight / 60) % 24;
  const minutes = minutesSinceMidnight % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
};

const appendMessage = (
  from: "agent" | "customer",
  text: string,
  time: string
): void => {
  const row = document.createElement("div");
  row.className = `msg msg--${from}`;

  const meta = document.createElement("div");
  meta.className = "msg__meta";
  meta.textContent = `${from === "agent" ? AGENT_NAME : CUSTOMER_NAME} · ${time}`;

  const bubble = document.createElement("div");
  bubble.className = "msg__bubble";
  bubble.textContent = text;

  row.append(meta, bubble);
  historyEl.append(row);
  historyEl.scrollTop = historyEl.scrollHeight;
};

const seedHistory = (): void => {
  const firstMessageAt = 9 * 60 + 14;
  SEED_MESSAGES.forEach((message, index) => {
    appendMessage(message.from, message.text, formatClock(firstMessageAt + index * 2));
  });
};

const clockNow = (): string => {
  const now = new Date();
  return formatClock(now.getHours() * 60 + now.getMinutes());
};

// --- Lexical composer ------------------------------------------------------

let editor: LexicalEditor | null = null;
let editorElement: HTMLElement | null = null;
let editorTeardown: Array<() => void> = [];

const syncPlaceholder = (): void => {
  const isEmpty = editor
    ? editor.getEditorState().read(() => $getRoot().getTextContent() === "")
    : true;
  lexicalPlaceholder.classList.toggle("is-hidden", !isEmpty);
};

const syncHintAttributes = (): void => {
  const strip = stripHintsToggle.checked;
  const apply = (el: HTMLElement | null, substrate: Substrate) => {
    if (!el) return;
    for (const [name, value] of Object.entries(HINT_ATTRIBUTES[substrate])) {
      if (strip) el.removeAttribute(name);
      else el.setAttribute(name, value);
    }
  };
  apply(editorElement, "lexical");
  apply(textarea, "textarea");
};

const mountLexicalComposer = (): void => {
  const el = document.createElement("div");
  el.className = "composer__editor";
  el.contentEditable = "true";
  el.setAttribute("role", "textbox");
  el.setAttribute("aria-multiline", "true");
  lexicalHost.append(el);
  editorElement = el;
  syncHintAttributes();

  editor = createEditor({
    namespace: "cxone-harness",
    onError: (error) => console.error("[harness] lexical:", error),
  });
  editor.setRootElement(el);
  editorTeardown.push(registerPlainText(editor));
  editorTeardown.push(editor.registerUpdateListener(syncPlaceholder));
  editor.update(() => {
    const root = $getRoot();
    if (root.getChildrenSize() === 0) root.append($createParagraphNode());
  });
  syncPlaceholder();
};

const unmountLexicalComposer = (): void => {
  for (const teardown of editorTeardown) teardown();
  editorTeardown = [];
  editor?.setRootElement(null);
  editorElement?.remove();
  editor = null;
  editorElement = null;
};

// Simulates CXone swapping contacts: the composer node the content script
// attached to is gone, and a brand new editor takes its place. Deliberately
// does not refocus - re-attaching is the content script's job, on the next
// focusin.
const remount = (): void => {
  unmountLexicalComposer();
  mountLexicalComposer();
};

// --- sending ---------------------------------------------------------------

const clearLexical = (): string => {
  if (!editor) return "";
  const text = editor.getEditorState().read(() => $getRoot().getTextContent());
  editor.update(() => {
    const root = $getRoot();
    root.clear();
    const paragraph = $createParagraphNode();
    root.append(paragraph);
    paragraph.select();
  });
  return text;
};

const clearTextarea = (): string => {
  const text = textarea.value;
  textarea.value = "";
  return text;
};

const send = (substrate: Substrate): void => {
  const text = (substrate === "lexical" ? clearLexical() : clearTextarea()).trim();
  if (text) appendMessage("agent", text, clockNow());
};

// Runs in the capture phase on the composer's wrapper, so a "sending" Enter is
// stopped before it ever reaches Lexical's own root-element listeners.
const handleComposerKeyDown = (event: KeyboardEvent, substrate: Substrate): void => {
  if (!enterSendsToggle.checked) return;
  if (event.key !== "Enter") return;
  if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
  if (event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  event.stopPropagation();
  send(substrate);
};

const syncComposerHint = (): void => {
  composerHint.textContent = enterSendsToggle.checked
    ? "Enter sends the message · Shift+Enter makes a new line"
    : "Enter makes a new line · turn on “Enter sends” to simulate sending";
};

// --- standalone mode -------------------------------------------------------

// Runs the autocomplete without the extension installed, by loading the BUILT
// content script into this page. It is loaded as a script tag on purpose, not
// as an import: the content script has to stay a self-contained classic script,
// and sharing modules with this page would make the bundler hoist them into a
// chunk that dist/assets/cxone.js would then have to import. This way the
// harness exercises the real artifact, and cannot break it.
const buildStandaloneControls = (): void => {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn";
  button.textContent = "Enable standalone ghost (no extension)";

  const note = document.createElement("p");
  note.className = "panel__note";
  note.textContent =
    "Loads /assets/cxone.js into this page. Needs npm run build first, and a server that serves dist/ (npm run preview).";

  button.addEventListener("click", () => {
    button.disabled = true;
    const script = document.createElement("script");
    script.src = "/assets/cxone.js";
    script.addEventListener("load", () => {
      note.textContent =
        "Loaded /assets/cxone.js. Click into a composer and start typing.";
    });
    script.addEventListener("error", () => {
      button.disabled = false;
      note.textContent =
        "Could not load /assets/cxone.js. Run npm run build, then open this page from npm run preview.";
    });
    document.head.append(script);
  });

  standaloneControls.append(button, note);
};

// --- wiring ----------------------------------------------------------------

seedHistory();
mountLexicalComposer();
syncComposerHint();
buildStandaloneControls();
initTranscriptHarness();

lexicalHost.addEventListener(
  "keydown",
  (event) => handleComposerKeyDown(event, "lexical"),
  true
);
textarea.addEventListener(
  "keydown",
  (event) => handleComposerKeyDown(event, "textarea"),
  true
);
stripHintsToggle.addEventListener("change", syncHintAttributes);
enterSendsToggle.addEventListener("change", syncComposerHint);
remountButton.addEventListener("click", remount);

// Seam for the autocomplete controller and for manual poking from the console.
window.__sjwHarness = {
  getComposerEl: () => editorElement,
  remount,
};
