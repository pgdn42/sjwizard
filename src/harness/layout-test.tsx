// SJ Wizard - local harness for the panel's module layout.
//
// Dev only: layout-test.html loads this through the Vite dev server, and it is
// not a rollup input, so it never ships. It renders the panel's real flex
// container and real ModuleWrapper around the real ChatModule and
// AssistantModule, with nothing behind them: the chat templates are mock data
// passed as props, and the assistant runs the real store (createAssistStore)
// on fake dependencies - an in-memory storage seeded with one answered thread
// and an assist draft, and an sj-rag client that never leaves the page.
//
// The layout is local state wired to the same span, collapse and resize
// handlers App uses, so the width menu, the presets and the panel width below
// can be tried without Firebase or the extension.

import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type { DragEndEvent } from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  rectSortingStrategy,
} from "@dnd-kit/sortable";
import { ChatModule } from "../components/ChatModule";
import { AssistantModule } from "../components/AssistantModule";
import { ModuleWrapper, MODULE_GAP } from "../components/ModuleWrapper";
import { createAssistStore, type StorageLike } from "../assist/store";
import { AssistError } from "../assist/sjRagClient";
import { ComposerError } from "../sync/cxoneTab";
import type { AskRequest, RagAnswer, SjRagClient, Thread } from "../assist/types";
import { ASSIST_DRAFT_KEY, RAG_THREADS_KEY } from "../assist/types";
import type { ChatTemplateData, FormData, ModuleLayout, ModuleSpan } from "../types";
// The panel's own styles, read-only: index.css is main.tsx's, modules.css App's.
import "../index.css";
import "../components/modules.css";

// --- a chrome stand-in -------------------------------------------------------

// ChatModule's insert mode calls chrome.tabs.query directly, which throws in a
// plain tab. This is only enough for that to find no CXone tab and say so;
// storage and permissions stay absent, so everything else takes its dev-tab path.
// Chromium gives every page a bare `window.chrome`, so fill in the missing
// pieces rather than keying off the global itself.
{
  const g = globalThis as unknown as { chrome?: Record<string, unknown> };
  const stub = g.chrome ?? (g.chrome = {});
  if (!stub.tabs) {
    stub.tabs = {
      query: (_query: unknown, callback: (tabs: { id?: number; active?: boolean }[]) => void) =>
        callback([]),
    };
  }
  if (!stub.runtime) stub.runtime = { lastError: undefined };
}

// --- mock chat templates -----------------------------------------------------

const USER_ID = "harness-user";

function template(
  id: string,
  se: [string, string] | null,
  en: [string, string] | null,
  owner = USER_ID
): ChatTemplateData {
  return {
    id,
    labelSE: se?.[0] ?? "",
    contentSE: se?.[1] ?? "",
    labelEN: en?.[0] ?? "",
    contentEN: en?.[1] ?? "",
    visibility: owner === USER_ID ? "private" : "public",
    ownerId: owner,
  };
}

const CHAT_TEMPLATES: ChatTemplateData[] = [
  template(
    "greet",
    ["Hälsning", "Hej och välkommen till SJ kundservice! Vad kan jag hjälpa dig med idag?"],
    ["Greeting", "Hi and welcome to SJ customer service! How can I help you today?"]
  ),
  template(
    "wait",
    ["Ett ögonblick", "Tack för att du väntar, jag kollar upp det här åt dig."],
    ["One moment", "Thank you for waiting, I'm looking into this for you."]
  ),
  template(
    "booking",
    ["Bokningsnummer", "Kan du skicka ditt bokningsnummer? Det börjar med två bokstäver."],
    ["Booking number", "Could you send me your booking number? It starts with two letters."],
    "someone-else"
  ),
  template(
    "delay",
    ["Förseningsersättning", "Vid förseningar över 20 minuter kan du ansöka om ersättning på sj.se/ersattning."],
    ["Delay compensation", "For delays over 20 minutes you can apply for compensation at sj.se/en/compensation."]
  ),
  template(
    "refund",
    ["Återbetalning", "Återbetalningen görs till samma betalkort som användes vid köpet, inom 5–7 bankdagar."],
    ["Refund", "The refund goes back to the card used for the purchase, within 5-7 banking days."],
    "someone-else"
  ),
  template(
    "rebook",
    ["Ombokning", "Jag har bokat om din resa. Den nya biljetten skickas till din e-post."],
    ["Rebooking", "I have rebooked your journey. The new ticket is sent to your email."]
  ),
  template(
    "bike",
    ["Cykel ombord", "Cykel kan tas med på regionaltåg med cykelplats. Boka cykelplatsen i förväg."],
    ["Bike on board", "Bikes are allowed on regional trains with a bike space. Book the space in advance."]
  ),
  template(
    "pet",
    ["Husdjur", "Husdjur får följa med i vagnar märkta för djur. Hundar ska vara kopplade."],
    ["Pets", "Pets may travel in carriages marked for animals. Dogs must be kept on a leash."],
    "someone-else"
  ),
  template("en-only-intl", null, [
    "International tickets",
    "For journeys outside Sweden, please contact the operating partner directly.",
  ]),
  template(
    "en-only-card",
    null,
    ["Foreign card", "Some foreign cards need 3-D Secure; please check with your bank if the payment fails."],
    "someone-else"
  ),
  template("se-only-sjprio", ["SJ Prio", "Dina SJ Prio-poäng registreras automatiskt när du reser med ditt medlemsnummer."], null),
  template(
    "se-only-pension",
    ["Pensionärsrabatt", "Pensionärsrabatten gäller från 65 år och väljs när du bokar biljetten."],
    null,
    "someone-else"
  ),
  template(
    "closing",
    ["Avslutning", "Tack för att du kontaktade SJ, ha en fin resa!"],
    ["Closing", "Thank you for contacting SJ, have a pleasant journey!"]
  ),
  template(
    "lost",
    ["Hittegods", "Anmäl borttappade saker via formuläret för hittegods på sj.se."],
    ["Lost property", "Report lost items through the lost property form on sj.se."]
  ),
  template(
    "long",
    [
      "Mycket lång mall som testar radbrytning och marquee i smala kolumner",
      "En lång mall för att se hur texten beter sig när modulen bara får en tredjedel av raden.",
    ],
    [
      "A very long template label that tests wrapping and marquee in narrow columns",
      "A long template to see how the text behaves when the module only gets a third of the row.",
    ]
  ),
];

const FORM_DATA: FormData = {
  ersattning: {
    caseNumber: "",
    decision: "AVSLAG",
    trainNumber: "",
    departureDate: "",
    departureStation: "",
    arrivalStation: "",
    delay: "",
    producer: "",
    subCases: [],
  },
  ticket: { bookingNumber: "", cardNumber: "", cost: "" },
  merkostnader: {
    caseNumber: "",
    category: "Mat",
    decision: "Godkänd",
    compensation: "",
    subCases: [],
  },
  templates: { selectedTemplate: "", templateContent: "" },
  notes: { bookingNumber: "", newBookingNumber: "", extraNote: "", notesContent: "" },
};

// --- the assistant, on fake dependencies -------------------------------------

const ANSWER: RagAnswer = {
  id: "srv-harness-1",
  answer: "(full answer, sources block included - only ever sent back as history)",
  answerBody: [
    "Du har rätt till **förseningsersättning** när tåget är minst 20 minuter sent:",
    "",
    "- 20–39 minuter: 25 % av biljettpriset",
    "- 40–59 minuter: 50 %",
    "- 60 minuter eller mer: 75 %",
    "",
    "Kunden ansöker på [sj.se/ersattning](https://www.sj.se/ersattning), senast tre månader efter resan.",
  ].join("\n"),
  internalNote:
    "Så hanterar vi det vanligtvis: kontrollera förseningen mot trafikdata innan beslut, och bevilja inte dubbelt för samma resa.",
  sources: [
    {
      url: "https://www.sj.se/ersattning",
      title: "Ersättning vid försening",
      section: "Belopp",
      internal: false,
    },
    {
      url: "https://kb.sj.internal/rutiner/forsening",
      title: "Rutin: förseningsärenden",
      section: "Handläggning",
      internal: true,
    },
  ],
  noSource: false,
  timing: { totalMs: 2140 },
};

const THREAD_ID = "harness-thread-1";
const FOLLOW_UP = "Gäller samma belopp för SJ Regional?";

const SEEDED_THREADS: Thread[] = [
  {
    id: THREAD_ID,
    createdAt: Date.now() - 60_000,
    turns: [
      {
        id: "harness-turn-1",
        question: "Hur mycket ersättning får kunden vid försening?",
        status: "done",
        result: ANSWER,
        askedAt: Date.now() - 60_000,
      },
    ],
  },
];

const DRAFT_INPUT = "hej, vi har tittat på ditt ärende och du får pengar tillbaka för förseningen typ inom en vecka";

const SEEDED_DRAFT = {
  input: DRAFT_INPUT,
  inputOrigin: "typed",
  target: "sv",
  targetPinned: false,
  style: "polish",
  instruction: "",
  result: {
    text: "Hej! Vi har gått igenom ditt ärende och du får ersättning för förseningen. Pengarna betalas ut inom en vecka.",
    request: { input: DRAFT_INPUT, target: "sv", style: "polish", instruction: "", grabId: null },
  },
};

/** chrome.storage.local in memory, holding the seeded threads and draft. */
function memoryStorage(): StorageLike {
  const items: Record<string, unknown> = {
    [RAG_THREADS_KEY]: SEEDED_THREADS,
    [ASSIST_DRAFT_KEY]: SEEDED_DRAFT,
  };
  return {
    get: async (key) => (key in items ? { [key]: structuredClone(items[key]) } : {}),
    set: async (next) => {
      Object.assign(items, structuredClone(next));
    },
  };
}

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new AssistError({ kind: "aborted", message: "Stopped." }));
    });
  });

/**
 * sj-rag without the server. The seeded follow-up never gets its answer, so it
 * stays pending with its progress line; any other question is answered after
 * a moment, and a rephrase echoes a tidied copy.
 */
const fakeClient: SjRagClient = {
  health: async () => ({ ok: true, features: ["rephrase", "answerBody"] }),
  checkKey: async () => {},
  async ask(request: AskRequest) {
    request.onEvent?.({ type: "status", text: "Söker i kunskapsbanken…" });
    if (request.question === FOLLOW_UP) {
      await new Promise<never>((_, reject) =>
        request.signal?.addEventListener("abort", () =>
          reject(new AssistError({ kind: "aborted", message: "Stopped." }))
        )
      );
    }
    await wait(1200, request.signal);
    return { ...ANSWER, id: `srv-${Date.now()}` };
  },
  feedback: async () => {},
  async rephrase(request) {
    await wait(800, request.signal);
    const text = request.text.trim();
    return { text: text.charAt(0).toUpperCase() + text.slice(1), timing: { totalMs: 800 } };
  },
};

const storage = memoryStorage();

const assistStore = createAssistStore({
  getConfig: async () => ({ baseUrl: "http://localhost:8000", apiKey: "harness" }),
  subscribeConfig: () => () => {},
  hasPermission: async () => true,
  subscribePermissions: () => () => {},
  createClient: () => fakeClient,
  bridge: {
    read: async () => {
      throw new ComposerError("no-tab");
    },
    replace: async () => ({ success: false, reason: "no-composer" }),
    insert: async () => false,
  },
  storage: () => storage,
});

/**
 * Starts the store, waits for it to read the seeded threads back, and asks the
 * follow-up, so the thread shows a done answer above a pending turn.
 */
async function seedAssistant() {
  await assistStore.checkServer();
  for (let i = 0; i < 50 && assistStore.getState().threads.length === 0; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assistStore.followUp(THREAD_ID, FOLLOW_UP);
}

// --- the harness -------------------------------------------------------------

const TITLES: Record<string, string> = {
  chat: "Chat Templates",
  assistant: "Assistant",
  dummy: "Dummy",
};

const START_LAYOUT: ModuleLayout[] = [
  { id: "chat", isCollapsed: false, span: "1/2", height: "520px" },
  { id: "assistant", isCollapsed: false, span: "1/2", height: "520px" },
  { id: "dummy", isCollapsed: false },
];

const PRESETS: { label: string; spans: Record<string, ModuleSpan> }[] = [
  { label: "Chat ½ + Assistant ½", spans: { chat: "1/2", assistant: "1/2", dummy: "full" } },
  { label: "Chat ⅓ + Assistant ⅔", spans: { chat: "1/3", assistant: "2/3", dummy: "full" } },
  { label: "Chat ⅔ + Assistant ⅓", spans: { chat: "2/3", assistant: "1/3", dummy: "full" } },
  { label: "Three thirds", spans: { chat: "1/3", assistant: "1/3", dummy: "1/3" } },
  { label: "All full", spans: { chat: "full", assistant: "full", dummy: "full" } },
];

const PANEL_WIDTHS = [360, 420, 480, 540];

function DummyModule() {
  return (
    <div className="section-container" style={{ padding: "28px 10px 10px" }}>
      <strong>Dummy module</strong>
      <p style={{ margin: "6px 0 0" }}>
        Plain content, to see the row below the pair wrap and fill. Drag the bottom-right corner to
        change the height; the width follows the span.
      </p>
    </div>
  );
}

function Harness() {
  const [layout, setLayout] = useState<ModuleLayout[]>(START_LAYOUT);
  const [panelWidth, setPanelWidth] = useState(540);
  const [order, setOrder] = useState<string[]>([]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  // The same updates App makes, on local state instead of userSettings.
  const update = (id: string, change: Partial<ModuleLayout>) =>
    setLayout((prev) => prev.map((item) => (item.id === id ? { ...item, ...change } : item)));
  const handleSpanChange = (id: string, span: ModuleSpan) => update(id, { span });
  const handleToggleCollapse = (id: string, isCollapsed: boolean) => update(id, { isCollapsed });
  const handleResizeEnd = (id: string, _width: string, height: string) => update(id, { height });
  const handleRemove = (id: string) => setLayout((prev) => prev.filter((item) => item.id !== id));

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    setLayout((prev) => {
      const from = prev.findIndex((item) => item.id === active.id);
      const to = prev.findIndex((item) => item.id === over.id);
      return arrayMove(prev, from, to);
    });
  };

  const applyPreset = (spans: Record<string, ModuleSpan>) =>
    setLayout((prev) => prev.map((item) => ({ ...item, span: spans[item.id] ?? item.span })));

  const barStyle: React.CSSProperties = {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "6px",
    padding: "8px",
    borderBottom: "1px solid var(--color-border, #444)",
    fontSize: "13px",
  };

  return (
    <div style={{ width: "100%" }}>
      <div style={barStyle}>
        <strong style={{ marginRight: "6px" }}>Layout harness</strong>
        {PRESETS.map((preset) => (
          <button key={preset.label} onClick={() => applyPreset(preset.spans)}>
            {preset.label}
          </button>
        ))}
        <button onClick={() => setLayout(START_LAYOUT)}>Reset</button>
      </div>
      <div style={barStyle}>
        <span>Panel width:</span>
        {PANEL_WIDTHS.map((w) => (
          <button key={w} onClick={() => setPanelWidth(w)} aria-pressed={panelWidth === w}>
            {w}px{panelWidth === w ? " ✓" : ""}
          </button>
        ))}
        <input
          type="range"
          min={280}
          max={800}
          value={panelWidth}
          onChange={(e) => setPanelWidth(Number(e.target.value))}
          aria-label="Panel width"
        />
        <span>{panelWidth}px</span>
      </div>

      <div
        style={{
          width: `${panelWidth}px`,
          margin: "12px 0 0 12px",
          outline: "1px dashed rgba(128, 128, 128, 0.6)",
        }}
      >
        <div className="app-container" style={{ maxWidth: "none" }}>
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: `${MODULE_GAP}px`, justifyContent: "flex-start", alignItems: "flex-start" }}>
              <SortableContext items={layout.map((item) => item.id)} strategy={rectSortingStrategy}>
                {layout.map((item) => {
                  let content;
                  if (item.id === "chat") {
                    content = (
                      <ChatModule
                        chatTemplates={CHAT_TEMPLATES}
                        userId={USER_ID}
                        formData={FORM_DATA}
                        templateOrder={order}
                        onOrderChange={setOrder}
                      />
                    );
                  } else if (item.id === "assistant") {
                    content = <AssistantModule store={assistStore} />;
                  } else {
                    content = <DummyModule />;
                  }
                  return (
                    <ModuleWrapper
                      key={item.id}
                      id={item.id}
                      title={TITLES[item.id] || item.id}
                      isCollapsed={item.isCollapsed}
                      onToggleCollapse={handleToggleCollapse}
                      span={item.span}
                      onSpanChange={handleSpanChange}
                      height={item.height}
                      onResizeEnd={handleResizeEnd}
                      onRemove={handleRemove}
                    >
                      {content}
                    </ModuleWrapper>
                  );
                })}
              </SortableContext>
            </div>
          </DndContext>
        </div>
      </div>

      <pre style={{ margin: "12px", fontSize: "11px", opacity: 0.75 }}>
        {JSON.stringify(layout, null, 2)}
      </pre>
    </div>
  );
}

void seedAssistant().then(() => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <Harness />
    </StrictMode>
  );
});
