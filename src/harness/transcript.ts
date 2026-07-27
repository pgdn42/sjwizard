// SJ Wizard - local stand-in for the CXone chat transcript, and a readout of
// what the capture made of it.
//
// The composer half of this harness rebuilds the substrate the autocomplete
// types into. This half rebuilds the DOM the capture reads: an
// `#interaction-space` panel with a contact number in its header, rows found by
// `.placeIcontoRight`, timestamps behind the workspace's own data-testids, and
// the delivered checkmark that is the only thing telling an outbound row from
// an inbound one. The markup below is lifted from the real workspace extract
// (the same one `src/content/capture/fixtures.ts` is frozen from) rather than
// invented, because a harness the parser passes and CXone fails is worse than
// no harness at all.
//
// Nothing under src/content/ may be imported from here, at value level or any
// other: the content script has to stay a self-contained classic script, and
// sharing a module with this page would make the bundler hoist it into a chunk
// that dist/assets/cxone.js would then have to import. That is why the markup
// is duplicated instead of imported, and why the store's shape is restated in
// `ProbeStore` below rather than pulled from its own module.
//
// The capture itself is only reachable in standalone mode, for the same reason
// `__sjwInsertProbe` is: the copy the extension injects runs in an isolated
// world whose window this page cannot see.

/* --------------------------- lifted CXone markup -------------------------- */

/**
 * The delivered checkmark the workspace renders next to the timestamp on
 * outbound rows, verbatim: one path, `fill="#767676"`, and an empty viewBox.
 */
const DELIVERED_CHECK =
  '<svg class="MuiSvgIcon-root MuiSvgIcon-fontSizeMedium css-1n4vzjb" focusable="false" aria-hidden="true" viewBox=""><path fill-rule="evenodd" clip-rule="evenodd" d="M11.0791 1.08736C11.307 1.31516 11.307 1.68451 11.0791 1.91232L4.66248 8.32898C4.43467 8.55679 4.06533 8.55679 3.83752 8.32898L0.920854 5.41232C0.693049 5.18451 0.693049 4.81516 0.920854 4.58736C1.14866 4.35955 1.51801 4.35955 1.74581 4.58736L4.25 7.09155L10.2542 1.08736C10.482 0.859552 10.8513 0.859552 11.0791 1.08736Z" fill="#767676"></path></svg>';

/**
 * The tag button beside the sender name, inside `.placeIcontoRight`. It carries
 * an svg of its own - the one the direction check must not mistake for the
 * delivered checkmark.
 */
const tagPopover = (ariaLabel: string): string =>
  `<div class="MuiBox-root css-0"><div class="MuiBox-root css-0" tabindex="0" aria-label="${ariaLabel}" role="button" data-testid="open-popover"><svg class="MuiSvgIcon-root MuiSvgIcon-fontSizeMedium css-vubbuv" focusable="false" aria-hidden="true" viewBox="0 0 20 18" xmlns="http://www.w3.org/2000/svg" width="18" height="14" fill="none">0</svg></div></div>`;

/**
 * The card in the left rail. The queue name is on it twice - as an aria-label
 * and as text - and the channel icon's `<title>` is what says it is a webchat,
 * which is how the capture knows which language the conversation is in.
 */
const RAIL_CARD = `<div class="interaction MuiBox-root css-0" role="region" data-testid="interaction-f6f6da19-969a-4da2-af48-6b9e329fa219" tabindex="0" aria-haspopup="true" style="position: relative;">
  <div class="MuiPaper-root MuiPaper-elevation MuiPaper-rounded MuiPaper-elevation1 MuiCard-root ccf-interaction css-1dgr6ct" aria-label="Card" data-testid="contact-card-1" aria-labelledby="CHAT_IB">
    <div class="MuiBox-root css-2yplm6">
      <div class="MuiBox-root css-7l26r7">
        <div class="css-ofo63b">
          <div aria-label="Unknown" locale="en-US" class=""><p class="MuiTypography-root MuiTypography-inherit css-w5oodn">Unknown</p></div>
          <div class="MuiBox-root css-1xhj18k">
            <div class="MuiBox-root css-179ws4o" aria-label="SJ_CI_EN_App" locale="en-US"><p class="MuiTypography-root MuiTypography-inherit css-1352336">SJ_CI_EN_App</p></div>
          </div>
        </div>
      </div>
      <hr class="MuiDivider-root MuiDivider-fullWidth MuiDivider-vertical css-jphkvq" data-testid="card-divider">
      <div class="MuiBox-root css-4v5z33">
        <svg class="MuiSvgIcon-root MuiSvgIcon-fontSizeMedium css-vubbuv" focusable="false" aria-hidden="false" viewBox="0 0 25 26" id="CHAT_IB" aria-labelledby="CHAT_IB"><title id="CHAT_IB">Inbound Chat</title></svg>
        <p class="MuiTypography-root MuiTypography-inherit css-1hgsmh4" aria-live="off"><span>19 min</span></p>
      </div>
    </div>
  </div>
</div>`;

/** The interaction header, where the contact number is rendered as text. */
const headerHtml = (contactNo: string, count: number): string =>
  `<div class="MuiBox-root css-jyqpn3">
  <div class="MuiBox-root css-g56lw2">
    <div class="MuiBox-root css-1j7h0ii">
      <span class="MuiBox-root css-omrkd1"><span>
        <span class="MuiTypography-root MuiTypography-caption css-1aoq464" style="margin-top: 0.25rem; font-size: 1em; font-weight: 600; display: inline; margin-right: 0.2em;">${count}</span>
        <h5 class="MuiTypography-root MuiTypography-h5 css-1sim2m" style="margin-top: 0.25rem; font-size: 1em; font-weight: 600; display: inline;">Messages</h5>
      </span></span>
      <span class="MuiBox-root css-1pzdyyh">
        <span class="MuiBox-root css-vxcmzt"><p class="MuiTypography-root MuiTypography-inherit css-1uk1gs8">Private</p></span>
        <span>|</span>
        <span>#${contactNo}</span>
      </span>
    </div>
  </div>
</div>`;

/**
 * One transcript row. Inbound and outbound differ in three places and only
 * three: the build hashes (which nothing may read), the delivered checkmark
 * (which is the whole signal), and whether a sender name was rendered.
 */
const rowHtml = (message: Message): string => {
  const agent = message.direction === "agent";
  const sender = escapeHtml(message.sender);
  return `<div class="MuiBox-root ${agent ? "css-10gqt5m" : "css-qo2t75"}">
  <div class="placeIcontoRight" style="display: inline-flex;">
    <div>${sender || " "}</div>
    ${tagPopover(`${sender} 0 tag`)}
  </div>
  <div class="MuiBox-root css-fa7ybv">
    <div class="MuiBox-root ${agent ? "css-0" : "css-1ufe6cl"}">
      <div class="MuiBox-root ${agent ? "css-1tujgzb" : "css-s5zfgo"}"><div class="css-z1809q">${escapeHtml(message.text)}</div></div>
    </div>
  </div>
  <div class="MuiBox-root ${agent ? "css-1n5i6fj" : "css-h2vtuw"}"></div>
  <div class="MuiBox-root ${agent ? "css-1rc505s" : "css-0"}">${agent ? DELIVERED_CHECK : ""}
    <div class="MuiBox-root ${agent ? "css-1tp4s51" : "css-1g21ep6"}" data-testid="timestamp" aria-live="off">
      <div aria-label="${tsLabel(message.at)}" data-testid="timestamp-tooltip" locale="en-US" class=""><p class="MuiTypography-root MuiTypography-inherit css-1uk1gs8">${relativeLabel(message.at)}</p></div>
    </div>
  </div>
</div>`;
};

/** The transcript panel: the element the observer attaches to. */
const panelHtml = (contactNo: string, messages: Message[]): string =>
  `<div class="MuiBox-root css-18vl464" data-testid="interaction-space" id="interaction-space">
  ${headerHtml(contactNo, messages.length)}
  <div class="MuiBox-root css-1kwf7iw" aria-live="polite">
    ${messages.map(rowHtml).join("\n")}
    <div id="dummyBottomDivScroll"></div>
  </div>
</div>`;

/* ------------------------------- transcript ------------------------------- */

interface Message {
  direction: "agent" | "customer";
  /** As rendered. Blank on the bot and system rows, which have no sender. */
  sender: string;
  text: string;
  at: Date;
}

/** Two interactions to switch between, so the probe has something to compare. */
const CONTACTS = ["709359278306", "812004417755"] as const;

const AGENT_NAME = "Daniel Klemetti";

const minutesAgo = (minutes: number): Date =>
  new Date(Date.now() - minutes * 60 * 1000);

/**
 * Both transcripts, seeded once and then kept - so an interaction that is left
 * and come back to renders exactly what it rendered before, timestamps
 * included. That is what the workspace does, and it is the whole point of
 * switching back: the capture files a message under what the page said about
 * when it happened, so a faithful remount has to dedup down to nothing new.
 *
 * The first is the opening of the conversation the real extract was captured
 * from; the second is a Swedish one, so a switch is visible at a glance.
 */
const TRANSCRIPTS: { [contactNo: string]: Message[] } = {
  [CONTACTS[0]]: [
    {
      direction: "customer",
      sender: "",
      text: "__Begin Livechat Conversation__",
      at: minutesAgo(19),
    },
    {
      direction: "agent",
      sender: "",
      text: "What can I help you with?",
      at: minutesAgo(19),
    },
    {
      direction: "customer",
      sender: "",
      text: "Can I speak to a person?",
      at: minutesAgo(18),
    },
  ],
  [CONTACTS[1]]: [
    {
      direction: "customer",
      sender: "Erik Sundqvist",
      text: "Hej! Mitt tåg blev inställt i morse.",
      at: minutesAgo(4),
    },
    {
      direction: "agent",
      sender: AGENT_NAME,
      text: "Hej Erik! Tråkigt att höra, jag hjälper dig.",
      at: minutesAgo(3),
    },
  ],
};

/** The en-US clock the workspace renders in the tooltip: `MM/DD/YY h:mm AM`. */
const tsLabel = (at: Date): string => {
  const two = (value: number): string => String(value).padStart(2, "0");
  const hour = at.getHours();
  return `${two(at.getMonth() + 1)}/${two(at.getDate())}/${two(
    at.getFullYear() % 100
  )} ${hour % 12 || 12}:${two(at.getMinutes())} ${hour < 12 ? "AM" : "PM"}`;
};

/** What the row shows on screen, which is the half nothing is allowed to read. */
const relativeLabel = (at: Date): string => {
  const minutes = Math.max(0, Math.round((Date.now() - at.getTime()) / 60000));
  if (minutes === 0) return "just now";
  return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
};

/** Everything here goes in through innerHTML, so nothing goes in unescaped. */
const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/* --------------------------------- probe ---------------------------------- */

// The store's payload, restated: what this page needs to render a readout, and
// nothing more. It is a copy of a contract that lives in
// src/content/capture/types.ts, kept in step by hand on purpose - see the note
// at the top of this file.

interface ProbeMessage {
  id: string;
  direction: string;
  senderName: string;
  text: string;
  ts: number;
}

interface ProbeConversation {
  contactNo: string;
  queue: string;
  lang?: string;
  messages: ProbeMessage[];
}

interface ProbeStore {
  version: number;
  conversations: { [contactNo: string]: ProbeConversation };
}

declare global {
  interface Window {
    __sjwCaptureProbe?: () => Promise<ProbeStore | null>;
  }
}

/** How much of a message the readout shows before it gives up on the line. */
const TEXT_WIDTH = 44;

const clip = (text: string): string => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > TEXT_WIDTH ? `${flat.slice(0, TEXT_WIDTH - 1)}…` : flat;
};

const clock = (): string => new Date().toLocaleTimeString();

const renderProbe = (store: ProbeStore | null): string => {
  // Null is not an empty store: it is the read itself having failed, and the
  // two mean very different things when a capture looks like it did nothing.
  if (!store) return `${clock()} · storage would not answer.`;

  const conversations = Object.values(store.conversations);
  if (conversations.length === 0) {
    return `${clock()} · nothing captured yet.`;
  }

  const lines = [
    `${clock()} · ${conversations.length} conversation${
      conversations.length === 1 ? "" : "s"
    }`,
  ];
  for (const conversation of conversations) {
    lines.push(
      "",
      `#${conversation.contactNo}  ${conversation.queue || "(no queue)"}  ${
        conversation.lang ?? "(no lang)"
      }  ·  ${conversation.messages.length} message${
        conversation.messages.length === 1 ? "" : "s"
      }`
    );
    for (const message of conversation.messages) {
      lines.push(
        `  ${message.id.padEnd(7)}  ${message.direction.padEnd(8)}  ${clip(
          message.text
        )}`
      );
    }
  }
  return lines.join("\n");
};

/* --------------------------------- wiring --------------------------------- */

const query = <T extends HTMLElement>(selector: string): T => {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`harness: missing element ${selector}`);
  return el;
};

/**
 * Mounts the transcript and the probe readout, and wires the buttons that drive
 * them. Called once, from the harness entry.
 */
export function initTranscriptHarness(): void {
  const transcriptHost = query<HTMLDivElement>("#transcript-host");
  const probeOut = query<HTMLPreElement>("#probe-out");

  let contactIndex = 0;
  /** Never reset, so no two appended messages ever say the same thing. */
  let appended = 0;

  const contactNo = (): string => CONTACTS[contactIndex];
  const messages = (): Message[] => TRANSCRIPTS[contactNo()];

  transcriptHost.innerHTML = `<div class="transcript__rail">${RAIL_CARD}</div><div class="transcript__panel" id="panel-host"></div>`;
  const panelHost = query<HTMLDivElement>("#panel-host");

  const messageList = (): Element | null =>
    panelHost.querySelector('[aria-live="polite"]');

  const scrollToBottom = (): void => {
    transcriptHost.scrollTop = transcriptHost.scrollHeight;
  };

  /** Mounts a whole new panel, the way an interaction switch does. */
  const mountPanel = (): void => {
    panelHost.innerHTML = panelHtml(contactNo(), messages());
    scrollToBottom();
  };

  /**
   * Appends one row, which is what an arriving message really is: a single node
   * added to the list, not a re-render of it.
   */
  const append = (message: Message): void => {
    messages().push(message);
    const list = messageList();
    if (!list) return;
    const host = document.createElement("div");
    host.innerHTML = rowHtml(message);
    const row = host.firstElementChild;
    if (row) list.insertBefore(row, list.querySelector("#dummyBottomDivScroll"));
    scrollToBottom();
  };

  const appendCustomer = (): void => {
    appended += 1;
    append({
      direction: "customer",
      sender: "Anna Lindqvist",
      text: `Kan jag boka om resan? (${appended})`,
      at: new Date(),
    });
  };

  const appendAgent = (): void => {
    appended += 1;
    append({
      direction: "agent",
      sender: AGENT_NAME,
      text: `Absolut, jag tittar på det åt dig. (${appended})`,
      at: new Date(),
    });
  };

  /**
   * Every row node thrown away and rebuilt from the same messages - the replay
   * the workspace produces on a scroll, and the one the store has to dedup.
   */
  const rerender = (): void => {
    const list = messageList();
    if (!list) return;
    list.innerHTML = `${messages()
      .map(rowHtml)
      .join("\n")}\n<div id="dummyBottomDivScroll"></div>`;
    scrollToBottom();
  };

  /** The panel the observer attached to, gone, and another in its place. */
  const switchContact = (): void => {
    contactIndex = (contactIndex + 1) % CONTACTS.length;
    mountPanel();
  };

  const refreshProbe = async (): Promise<void> => {
    const probe = window.__sjwCaptureProbe;
    if (typeof probe !== "function") {
      probeOut.textContent =
        "No capture probe on this page yet.\n\nTurn on standalone mode above: it loads " +
        "/assets/cxone.js, which is what defines __sjwCaptureProbe and starts the capture.";
      return;
    }
    try {
      probeOut.textContent = renderProbe(await probe());
    } catch (error) {
      probeOut.textContent = `${clock()} · the probe threw: ${String(error)}`;
    }
  };

  mountPanel();
  void refreshProbe();

  query<HTMLButtonElement>("#btn-append-customer").addEventListener(
    "click",
    appendCustomer
  );
  query<HTMLButtonElement>("#btn-append-agent").addEventListener(
    "click",
    appendAgent
  );
  query<HTMLButtonElement>("#btn-rerender").addEventListener("click", rerender);
  query<HTMLButtonElement>("#btn-switch-contact").addEventListener(
    "click",
    switchContact
  );
  query<HTMLButtonElement>("#btn-probe-refresh").addEventListener("click", () => {
    void refreshProbe();
  });
}
