// Sample data for the history page, used only when it is opened as a plain tab
// with `?seed` in the address - `vite preview`, or `npm run dev`, where there
// is no extension and therefore no chrome.storage to read.
//
// It is invented from end to end: no contact number, name or booking here has
// ever belonged to anyone. What it exists for is coverage of the page's states -
// a conversation with a queue and one without, a bot row with no sender, a
// message with real newlines in it - so the layout can be looked at without a
// CXone tab open. Nothing fetches it and nothing writes it back.

import type { ChatHistoryStore } from "../content/capture/types";
import type { ChatTemplateMirror } from "../content/autocomplete/types";

/** Read once, at import. The sample is meant to look like the shift just now. */
const now = Date.now();
const minutesAgo = (minutes: number): number => now - minutes * 60 * 1000;

export const seedHistory: ChatHistoryStore = {
  version: 1,
  conversations: {
    "600120045301": {
      contactNo: "600120045301",
      queue: "SJ_CI_EN_App",
      lang: "en",
      firstSeenAt: minutesAgo(42),
      lastSeenAt: minutesAgo(31),
      messages: [
        {
          id: "seed-1",
          direction: "agent",
          senderName: "",
          text: "You are number 2 in the queue. An agent will be with you shortly.",
          ts: minutesAgo(42),
        },
        {
          id: "seed-2",
          direction: "customer",
          senderName: "Robin",
          text: "Hi! My morning train was cancelled and I had to take a later one. Can I claim anything for that?",
          ts: minutesAgo(40),
        },
        {
          id: "seed-3",
          direction: "agent",
          senderName: "Kim",
          text: "Hi Robin, sorry to hear that. Could you give me the booking number so I can have a look?",
          ts: minutesAgo(39),
        },
        {
          id: "seed-4",
          direction: "customer",
          senderName: "Robin",
          text: "Sure, it is XX1234.",
          ts: minutesAgo(37),
        },
        {
          id: "seed-5",
          direction: "agent",
          senderName: "Kim",
          text: "Thanks! Two things I can do from here:\n\n1. Refund the ticket to the card you paid with.\n2. Register the delay compensation, which is paid out separately.\n\nWhich would you like me to start with?",
          ts: minutesAgo(35),
        },
        {
          id: "seed-6",
          direction: "customer",
          senderName: "Robin",
          text: "Both please, thank you!",
          ts: minutesAgo(31),
        },
      ],
    },
    "synthetic:1r9wi7g": {
      contactNo: "synthetic:1r9wi7g",
      queue: "",
      firstSeenAt: minutesAgo(12),
      lastSeenAt: minutesAgo(9),
      messages: [
        {
          id: "seed-7",
          direction: "agent",
          senderName: "",
          text: "Welcome to SJ. All our agents are busy at the moment.",
          ts: minutesAgo(12),
        },
        {
          id: "seed-8",
          direction: "customer",
          senderName: "",
          text: "hej, appen visar inte min biljett",
          ts: minutesAgo(11),
        },
        {
          id: "seed-9",
          direction: "agent",
          senderName: "Kim",
          text: "Hej! Vad tråkigt. Har du provat att logga ut och in igen i appen?",
          ts: minutesAgo(9),
        },
      ],
    },
  },
};

/** The template mirror the page reads alongside the history. */
export const seedMirror: ChatTemplateMirror = {
  updatedAt: new Date(minutesAgo(90)).toISOString(),
  templates: [
    {
      id: "seed-template-1",
      labelSE: "Hälsning",
      contentSE: "Hej! Vad kan jag hjälpa till med i dag?",
      labelEN: "Greeting",
      contentEN: "Hi! What can I help you with today?",
      completeWhole: false,
      triggersSE: [],
      triggersEN: [],
    },
    {
      id: "seed-template-2",
      labelSE: "Förseningsersättning",
      contentSE: "Jag registrerar din förseningsersättning nu. Den betalas ut separat.",
      labelEN: "Delay compensation",
      contentEN: "I am registering your delay compensation now. It is paid out separately.",
      completeWhole: true,
      triggersSE: [],
      triggersEN: [],
    },
  ],
};
