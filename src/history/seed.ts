// Sample data for the history page, used only when it is opened as a plain tab
// with `?seed` in the address - `vite preview`, or `npm run dev`, where there
// is no extension and therefore no chrome.storage to read.
//
// It is invented from end to end: no contact number, name or booking here has
// ever belonged to anyone. What it exists for is coverage of the page's states -
// a conversation with a queue and one without, a bot row with no sender, a
// message with real newlines in it - so the layout can be looked at without a
// CXone tab open. Nothing fetches it and nothing writes it back.
//
// One line is deliberately typed out three times, in three different chats:
// the opener Kim starts every conversation with. That is what the suggestion
// strip is mining for, and without a repeat in here the strip has nothing to
// show and cannot be looked at at all.

import type { ChatHistoryStore } from "../content/capture/types";
import type { ChatTemplateMirror } from "../content/autocomplete/types";

/** Read once, at import. The sample is meant to look like the shift just now. */
const now = Date.now();
const minutesAgo = (minutes: number): number => now - minutes * 60 * 1000;

/** The line the strip is meant to find: said once in each Swedish chat. */
const OPENER = "Hej och tack för att du kontaktar SJ! Jag hjälper dig gärna med det.";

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
          text: OPENER,
          ts: minutesAgo(10),
        },
        {
          id: "seed-10",
          direction: "agent",
          senderName: "Kim",
          text: "Vad tråkigt! Har du provat att logga ut och in igen i appen?",
          ts: minutesAgo(9),
        },
      ],
    },
    "600120044118": {
      contactNo: "600120044118",
      queue: "SJ_CI_SE_App",
      lang: "se",
      firstSeenAt: minutesAgo(78),
      lastSeenAt: minutesAgo(71),
      messages: [
        {
          id: "seed-11",
          direction: "customer",
          senderName: "Mika",
          text: "Hej, mitt tåg blev inställt i morse och jag fick åka ett senare.",
          ts: minutesAgo(78),
        },
        {
          id: "seed-12",
          direction: "agent",
          senderName: "Kim",
          text: OPENER,
          ts: minutesAgo(77),
        },
        {
          id: "seed-13",
          direction: "agent",
          senderName: "Kim",
          text: "Kan du skicka bokningsnumret så tittar jag på det?",
          ts: minutesAgo(76),
        },
        {
          id: "seed-14",
          direction: "customer",
          senderName: "Mika",
          text: "Det är XX9876.",
          ts: minutesAgo(71),
        },
      ],
    },
    "600120044927": {
      contactNo: "600120044927",
      queue: "SJ_CI_SE_App",
      lang: "se",
      firstSeenAt: minutesAgo(25),
      lastSeenAt: minutesAgo(19),
      messages: [
        {
          id: "seed-15",
          direction: "customer",
          senderName: "Alex",
          text: "Går det att boka om en biljett till ett senare tåg samma dag?",
          ts: minutesAgo(25),
        },
        {
          id: "seed-16",
          direction: "agent",
          senderName: "Kim",
          text: OPENER,
          ts: minutesAgo(24),
        },
        {
          id: "seed-17",
          direction: "agent",
          senderName: "Kim",
          text: "Ja, så länge biljetten är ombokningsbar. Vilket datum gäller det?",
          ts: minutesAgo(22),
        },
        {
          id: "seed-18",
          direction: "customer",
          senderName: "Alex",
          text: "I morgon eftermiddag.",
          ts: minutesAgo(19),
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
