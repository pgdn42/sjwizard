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
  "Hejsan du chattar med @Namn.\nHur kan jag hjälpa dig?",
  "Greeting",
  "Hi, you're chatting with @Namn.\nHow can I help you?"
);
export const LOOKING = texts(
  "Kikar på det",
  "Hejsan du chattar med @Namn.\nEtt ögonblick så ska jag kika på det.",
  "Taking a look",
  "Hi, you're chatting with @Namn.\nOne moment, I'll take a look."
);

const CHAT: Texts[] = [
  GREETING,
  texts(
    "Bokningsnummer",
    "Hejsan du chattar med @Namn.\nHar du ett bokningsnummer jag kan titta på?",
    "Booking number",
    "Hi, you're chatting with @Namn.\nDo you have a booking number I can look at?"
  ),
  LOOKING,
  texts("Ett ögonblick", "Ett ögonblick så ska jag kika på det.", "One moment", "One moment, I'll take a look."),
  texts(
    "Avslut",
    "Om det inte var något annat så får jag önska dig en fin dag!",
    "Goodbye",
    "If there's nothing else, I'd like to wish you a nice day!"
  ),
  texts("Inga problem", "Inga problem. Ha det fint!", "No problem", "No problem. Take care!"),
];

const TEMPLATES: Texts[] = [
  texts(
    "Swishbetalning",
    "Tack för din återkoppling.\nJag har nu gjort en Swishbetalning på @Ersättning kronor till det Swishkonto du tidigare angav. Pengarna bör synas inom 1-2 bankdagar.",
    "Swish payment",
    "Thank you for getting back to us.\nI have now made a Swish payment of @Ersättning kronor to the Swish account you gave us earlier. The money should show up within 1-2 banking days."
  ),
];

export function standardTemplates(list: ListModuleId, ownerId: string): TemplateDraft[] {
  return (list === "chat" ? CHAT : TEMPLATES).map((t) => ({ ...t, ownerId, visibility: "private" }));
}
