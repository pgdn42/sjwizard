// What a new user starts with: one button or two per form, and lines that work
// in any chat as they stand. Nothing here states amounts, deadlines or rules,
// since nobody has checked them.

import type { CopyConfig, CustomButton, UserSettings } from "../types";
import { ALL_MODULES, type ListModuleId } from "./fields";
import { DEFAULT_THEME, type Platform, type TemplateDraft } from "./ports";

const SJ_TRAIN = "https://www.sj.se/trafikinformation/tag";

const button = (id: string, label: string, lines: string[], more: Partial<CustomButton> = {}): CustomButton => ({
  id,
  label,
  icon: "CopyIcon",
  type: "copy",
  displayType: "text",
  template: lines.join("\n"),
  ...more,
});

// The web page has no underärenden, so its buttons have none of their fields.
const CASE_BUTTONS: Record<Platform["kind"], () => CopyConfig> = {
  extension: () => ({
    ersattning: [
      button("std-evf-beslut", "Beslut", ["@Ärendenummer: @Beslut"]),
      button(
        "std-evf-logg",
        "Logg",
        [
          "Huvudärende @Huvudärende",
          "@Underärende-ärendenummer EVF @Underärende-beslut TÅG @Underärende-tågnummer @Underärende-avgångsdatum",
        ],
        { icon: "CopyCheckIcon", showMain: true, showSub: true }
      ),
      button(
        "std-evf-taginfo",
        "Tåginfo",
        [`${SJ_TRAIN}/@Underärende-tågnummer?date=@Underärende-avgångsdatum`],
        { type: "link", showMain: true, showSub: true }
      ),
    ],
    merkostnader: [
      button(
        "std-mk-logg",
        "Logg",
        [
          "Huvudärende @MK-huvudärende",
          "@MK-underärende-ärendenummer, @Underärende-kategori @Underärende-ersättning kr, @MK-underärende-beslut",
        ],
        { icon: "CopyCheckIcon", showMain: true, showSub: true }
      ),
    ],
  }),
  web: () => ({
    ersattning: [
      button("std-evf-beslut", "Beslut", ["@Ärendenummer: @Beslut"]),
      button("std-evf-logg", "Logg", ["@Ärendenummer EVF @Beslut TÅG @Tågnummer @Avgångsdatum"], {
        icon: "CopyCheckIcon",
      }),
      button("std-evf-taginfo", "Tåginfo", [`${SJ_TRAIN}/@Tågnummer?date=@Avgångsdatum`], { type: "link" }),
    ],
    merkostnader: [
      button("std-mk-logg", "Logg", ["@MK-ärendenummer, @Kategori @Ersättning kr, @MK-beslut"], {
        icon: "CopyCheckIcon",
      }),
    ],
  }),
};

export function standardSettings(kind: Platform["kind"]): UserSettings {
  return {
    copyConfig: {
      ...CASE_BUTTONS[kind](),
      ticket: [
        button("std-biljett-info", "Biljettinfo", [
          "Bokningsnummer: @Bokningsnummer",
          "Kortnummer: @Kortnummer",
        ]),
      ],
      notes: [button("std-not-notering", "Notering", ["@Anteckningar"])],
    },
    // No `layoutOrder`: stored settings are laid over these, and older ones
    // without the list would then show only this layout out of their three.
    savedLayouts: { "1": ALL_MODULES.map((id) => ({ id, isCollapsed: false })) },
    layoutNames: { "1": "Standard" },
    activeLayoutId: "1",
    userName: "",
    theme: DEFAULT_THEME,
    welcomed: false,
    guideSeen: false,
  };
}

type Texts = Pick<TemplateDraft, "labelSE" | "contentSE" | "labelEN" | "contentEN">;
const texts = (labelSE: string, contentSE: string, labelEN: string, contentEN: string): Texts => ({
  labelSE,
  contentSE,
  labelEN,
  contentEN,
});

/** The first visit and the settings show these two with the name in place. */
export const GREETING = texts(
  "Hälsning",
  "Hej! Jag heter @Namn. Vad kan jag hjälpa dig med?",
  "Greeting",
  "Hi! My name is @Namn. How can I help you?"
);
export const GOODBYE = texts(
  "Avslut",
  "Tack för att du hörde av dig. Ha en fin dag! /@Namn",
  "Goodbye",
  "Thanks for getting in touch. Have a nice day! /@Namn"
);

const CHAT: Texts[] = [
  GREETING,
  texts(
    "Tar över chatten",
    "Hej! Jag heter @Namn och tar över härifrån. Jag läser igenom chatten först, så det dröjer en liten stund.",
    "Taking over",
    "Hi! My name is @Namn and I'll take it from here. I'll read through the chat first, so it will be a moment."
  ),
  texts("Ett ögonblick", "Ett ögonblick, så kollar jag.", "One moment", "One moment, let me check."),
  texts(
    "Bokningsnummer",
    "Vad har du för bokningsnummer?",
    "Booking number",
    "Could I have your booking number, please?"
  ),
  texts(
    "Berätta mer",
    "Kan du berätta lite mer om vad som hände?",
    "Tell me more",
    "Could you tell me a bit more about what happened?"
  ),
  texts(
    "Kollar fortfarande",
    "Tack för att du väntar. Jag kollar fortfarande på det.",
    "Still looking",
    "Thanks for waiting. I'm still looking into it."
  ),
  texts(
    "Beklagar",
    "Vad tråkigt att det blev så. Jag ska se vad jag kan göra.",
    "Sorry",
    "I'm sorry to hear that. Let me see what I can do."
  ),
  texts(
    "Något mer",
    "Kan jag hjälpa dig med något mer?",
    "Anything else",
    "Is there anything else I can help you with?"
  ),
  GOODBYE,
];

const letter = (body: string) => `Hej!\n\n${body}\n\nHälsningar\n@Namn`;
const letterEN = (body: string) => `Hi,\n\n${body}\n\nKind regards,\n@Namn`;

const TEMPLATES: Texts[] = [
  texts(
    "Mottaget",
    letter("Tack för att du hörde av dig om tåg @Tågnummer den @Avgångsdatum. Jag tittar på ditt ärende nu."),
    "Received",
    letterEN("Thank you for contacting us about train @Tågnummer on @Avgångsdatum. I'm looking into your case now.")
  ),
  texts(
    "Beklagar förseningen",
    letter(
      "Jag beklagar att tåg @Tågnummer från @Avgångsstation till @Ankomststation blev försenat. Jag förstår att det ställde till det för dig."
    ),
    "Sorry about the delay",
    letterEN(
      "I'm sorry that train @Tågnummer from @Avgångsstation to @Ankomststation was delayed. I understand that it caused you trouble."
    )
  ),
  texts(
    "Fler uppgifter",
    letter("Jag behöver veta lite mer om din resa. Vad har du för bokningsnummer, och vad var det som hände?"),
    "More details",
    letterEN("I need to know a little more about your trip. What is your booking number, and what happened?")
  ),
  texts(
    "Kvitto saknas",
    letter("Jag hittar inget kvitto i ärende @MK-ärendenummer. Kan du skicka det till oss?"),
    "Receipt missing",
    letterEN("I can't find a receipt in case @MK-ärendenummer. Could you send it to us?")
  ),
  texts(
    "Nytt bokningsnummer",
    letter("Ditt nya bokningsnummer är @Nytt bokningsnummer. Trevlig resa!"),
    "New booking number",
    letterEN("Your new booking number is @Nytt bokningsnummer. Have a nice trip!")
  ),
  texts(
    "Ärendenummer",
    letter("Ditt ärendenummer är @Ärendenummer. Skriv gärna med det om du hör av dig igen."),
    "Case number",
    letterEN("Your case number is @Ärendenummer. Please include it if you contact us again.")
  ),
];

export function standardTemplates(list: ListModuleId, ownerId: string): TemplateDraft[] {
  return (list === "chat" ? CHAT : TEMPLATES).map((t) => ({ ...t, ownerId, visibility: "private" }));
}
