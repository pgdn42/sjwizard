// Real CXone transcript DOM, frozen as strings so the parser can be tested
// against the markup it actually has to survive.
//
// Everything here is lifted from the trimmed workspace extract in the vault
// (`02 - Architecture/assets/cxone-closed-interaction-extract.html`, captured
// from a closed webchat): nesting, class strings, ids, data-testids, aria-*
// and inline styles are as the workspace rendered them. Two liberties are
// taken, both deliberate:
//
//   - svg path data is dropped, except on the delivered checkmark - that one
//     is the signal the parser reads direction from, so it is kept in full.
//   - the degraded variants at the bottom are edits of the real rows (a
//     missing tooltip, a whitespace-only body, renamed build hashes), because
//     the extract is one healthy conversation and the parser has to hold up
//     when the workspace ships something less tidy.
//
// The `css-*` classes are MUI build hashes and change with every CXone
// release. They are reproduced for fidelity and nothing may key off them -
// RENAMED_HASH_ROW is the test that proves nothing does.
//
// This module is test-side only. Nothing in the extension imports it.

/**
 * The delivered checkmark the workspace renders next to the timestamp on
 * outbound rows, verbatim: one path, `fill="#767676"`, and an empty viewBox.
 * Its presence is the only thing that tells an agent row from a customer one.
 */
const DELIVERED_CHECK =
  '<svg class="MuiSvgIcon-root MuiSvgIcon-fontSizeMedium css-1n4vzjb" focusable="false" aria-hidden="true" viewBox=""><path fill-rule="evenodd" clip-rule="evenodd" d="M11.0791 1.08736C11.307 1.31516 11.307 1.68451 11.0791 1.91232L4.66248 8.32898C4.43467 8.55679 4.06533 8.55679 3.83752 8.32898L0.920854 5.41232C0.693049 5.18451 0.693049 4.81516 0.920854 4.58736C1.14866 4.35955 1.51801 4.35955 1.74581 4.58736L4.25 7.09155L10.2542 1.08736C10.482 0.859552 10.8513 0.859552 11.0791 1.08736Z" fill="#767676"></path></svg>';

/**
 * The tag button that sits beside the sender name, inside `.placeIcontoRight`.
 * It carries an svg of its own - the one the direction check must not mistake
 * for the delivered checkmark - and renders its tag count as text inside it.
 * `ariaLabel` is the sender name followed by " 0 tag", as the workspace builds
 * it, so a blank sender leaves the leading spaces behind.
 */
const tagPopover = (ariaLabel: string) =>
  `<div class="MuiBox-root css-0"><div class="MuiBox-root css-0" tabindex="0" aria-label="${ariaLabel}" role="button" data-testid="open-popover"><svg class="MuiSvgIcon-root MuiSvgIcon-fontSizeMedium css-vubbuv" focusable="false" aria-hidden="true" viewBox="0 0 20 18" xmlns="http://www.w3.org/2000/svg" width="18" height="14" fill="none">0</svg></div></div>`;

/* ------------------------------ message rows ------------------------------ */

/** Inbound row: no checkmark, blank sender, the conversation's opening marker. */
export const SYSTEM_BEGIN_ROW = `<div class="MuiBox-root css-qo2t75">
  <div class="placeIcontoRight" style="display: inline-flex;">
    <div> </div>
    ${tagPopover("  0 tag")}
  </div>
  <div class="MuiBox-root css-fa7ybv">
    <div class="MuiBox-root css-1ufe6cl">
      <div class="MuiBox-root css-s5zfgo"><div class="css-z1809q">__Begin Livechat Conversation__</div></div>
    </div>
  </div>
  <div class="MuiBox-root css-h2vtuw"></div>
  <div class="MuiBox-root css-0">
    <div class="MuiBox-root css-1g21ep6" data-testid="timestamp" aria-live="off">
      <div aria-label="07/26/26 8:42 AM" data-testid="timestamp-tooltip" locale="en-US" class=""><p class="MuiTypography-root MuiTypography-inherit css-1uk1gs8">19 minutes ago</p></div>
    </div>
  </div>
</div>`;

/** Outbound row from the bot: delivered checkmark, blank sender. */
export const BOT_ROW = `<div class="MuiBox-root css-10gqt5m">
  <div class="placeIcontoRight" style="display: inline-flex;">
    <div> </div>
    ${tagPopover("  0 tag")}
  </div>
  <div class="MuiBox-root css-fa7ybv">
    <div class="MuiBox-root css-0">
      <div class="MuiBox-root css-1tujgzb"><div class="css-z1809q">What can I help you with?</div></div>
    </div>
  </div>
  <div class="MuiBox-root css-1n5i6fj"></div>
  <div class="MuiBox-root css-1rc505s">${DELIVERED_CHECK}
    <div class="MuiBox-root css-1tp4s51" data-testid="timestamp" aria-live="off">
      <div aria-label="07/26/26 8:43 AM" data-testid="timestamp-tooltip" locale="en-US" class=""><p class="MuiTypography-root MuiTypography-inherit css-1uk1gs8">19 minutes ago</p></div>
    </div>
  </div>
</div>`;

/**
 * Outbound row the workspace writes when the bot hands the chat to a human.
 * Same shape as the bot row; the marker text is what identifies it.
 */
export const SYSTEM_HANDOFF_ROW = `<div class="MuiBox-root css-10gqt5m">
  <div class="placeIcontoRight" style="display: inline-flex;">
    <div> </div>
    ${tagPopover("  0 tag")}
  </div>
  <div class="MuiBox-root css-fa7ybv">
    <div class="MuiBox-root css-0">
      <div class="MuiBox-root css-1tujgzb"><div class="css-z1809q">&lt;internal message: agent mode&gt;</div></div>
    </div>
  </div>
  <div class="MuiBox-root css-1n5i6fj"></div>
  <div class="MuiBox-root css-1rc505s">${DELIVERED_CHECK}
    <div class="MuiBox-root css-1tp4s51" data-testid="timestamp" aria-live="off">
      <div aria-label="07/26/26 8:44 AM" data-testid="timestamp-tooltip" locale="en-US" class=""><p class="MuiTypography-root MuiTypography-inherit css-1uk1gs8">18 minutes ago</p></div>
    </div>
  </div>
</div>`;

/**
 * Outbound link preview: a MUI card where the text body would be. Its only
 * text is the link title, which nobody said out loud, so the row is dropped.
 * Note it renders no status area at all - the row's children are not a fixed
 * list.
 */
export const CARD_ROW = `<div class="MuiBox-root css-10gqt5m">
  <div class="placeIcontoRight" style="display: inline-flex;"><div> </div>${tagPopover("  0 tag")}</div>
  <div class="MuiBox-root css-fa7ybv">
    <div class="MuiBox-root css-0">
      <div class="MuiBox-root css-1tujgzb" style="padding: 0px; background-color: rgb(255, 255, 255);">
        <div class="MuiBox-root css-0">
          <div class="MuiPaper-root MuiPaper-elevation MuiPaper-rounded MuiPaper-elevation1 MuiCard-root css-1nin8nt">
            <div class="MuiCardMedia-root css-4k5ry6" role="img" title="Handling of personal data" style="background-image: url(&quot;https://www.sj.se/en/about-sj/terms-and-conditions/processing-of-personal-data&quot;);"></div>
            <div class="MuiBox-root css-118fsrq">
              <a class="MuiTypography-root MuiTypography-inherit MuiLink-root MuiLink-underlineHover css-16xgx5s" href="https://www.sj.se/en/about-sj/terms-and-conditions/processing-of-personal-data" target="_blank" rel="noopener noreferrer">
                <div class="MuiCardContent-root css-3j055"><p class="MuiTypography-root MuiTypography-body1 css-1cepgpg">Handling of personal data</p></div>
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
  <div class="MuiBox-root css-1rc505s">${DELIVERED_CHECK}
    <div class="MuiBox-root css-1tp4s51" data-testid="timestamp" aria-live="off"><div aria-label="07/26/26 8:43 AM" data-testid="timestamp-tooltip" locale="en-US" class=""><p class="MuiTypography-root MuiTypography-inherit css-1uk1gs8">19 minutes ago</p></div></div>
  </div>
</div>`;

/** Inbound row from the customer: no checkmark, blank sender. */
export const CUSTOMER_ROW = `<div class="MuiBox-root css-qo2t75">
  <div class="placeIcontoRight" style="display: inline-flex;"><div> </div>${tagPopover("  0 tag")}</div>
  <div class="MuiBox-root css-fa7ybv">
    <div class="MuiBox-root css-1ufe6cl">
      <div class="MuiBox-root css-s5zfgo"><div class="css-z1809q">Can I speak to a person?</div></div>
    </div>
  </div>
  <div class="MuiBox-root css-h2vtuw"></div>
  <div class="MuiBox-root css-0">
    <div class="MuiBox-root css-1g21ep6" data-testid="timestamp" aria-live="off"><div aria-label="07/26/26 8:44 AM" data-testid="timestamp-tooltip" locale="en-US" class=""><p class="MuiTypography-root MuiTypography-inherit css-1uk1gs8">18 minutes ago</p></div></div>
  </div>
</div>`;

/**
 * The agent's own message: outbound, a full display name, and a body the agent
 * typed across two lines. The newline below is a real one - it is what the
 * workspace keeps in the text node, and losing it would glue two sentences
 * together in the captured transcript.
 */
export const AGENT_MULTILINE_ROW = `<div class="MuiBox-root css-10gqt5m">
  <div class="placeIcontoRight" style="display: inline-flex;">
    <div>Daniel Klemetti</div>
    ${tagPopover("Daniel Klemetti 0 tag")}
  </div>
  <div class="MuiBox-root css-fa7ybv">
    <div class="MuiBox-root css-0">
      <div class="MuiBox-root css-1tujgzb"><div class="css-z1809q">Hello, you are chatting with Daniel.
Do you have a booking number I can look at?</div></div>
    </div>
  </div>
  <div class="MuiBox-root css-1n5i6fj"></div>
  <div class="MuiBox-root css-1rc505s">${DELIVERED_CHECK}
    <div class="MuiBox-root css-1tp4s51" data-testid="timestamp" aria-live="off"><div aria-label="07/26/26 8:51 AM" data-testid="timestamp-tooltip" locale="en-US" class=""><p class="MuiTypography-root MuiTypography-inherit css-1uk1gs8">10 minutes ago</p></div></div>
  </div>
</div>`;

/**
 * Outbound service message with inline links. The sender name ends in a space
 * the workspace puts there, and the body's markdown-ish link syntax survives
 * into the text because both halves render as anchors.
 */
export const SERVICE_ROW = `<div class="MuiBox-root css-10gqt5m">
  <div class="placeIcontoRight" style="display: inline-flex;">
    <div>Satisfaction Survey Service </div>
    ${tagPopover("Satisfaction Survey Service  0 tag")}
  </div>
  <div class="MuiBox-root css-fa7ybv">
    <div class="MuiBox-root css-0">
      <div class="MuiBox-root css-1tujgzb"><div class="css-z1809q">Thank you for contacting us! Please answer five short questions about today’s service. [<a href="https://ahoylink.com/5x7Vw2jNjR" target="_blank" rel="noreferrer" style="color: rgb(255, 255, 255);">https://ahoylink.com/5x7Vw2jNjR</a>](<a href="https://ahoylink.com/5x7Vw2jNjR" target="_blank" rel="noreferrer" style="color: rgb(255, 255, 255);">https://ahoylink.com/5x7Vw2jNjR</a>)</div></div>
    </div>
  </div>
  <div class="MuiBox-root css-1rc505s">${DELIVERED_CHECK}
    <div class="MuiBox-root css-1tp4s51" data-testid="timestamp" aria-live="off"><div aria-label="07/26/26 8:53 AM" data-testid="timestamp-tooltip" locale="en-US" class=""><p class="MuiTypography-root MuiTypography-inherit css-1uk1gs8">8 minutes ago</p></div></div>
  </div>
</div>`;

/**
 * Inbound row where the customer is signed in, so the workspace has a name for
 * them. Both the name and the body are padded here on purpose: the padding is
 * the workspace's, the double space inside "Anna  Lindqvist" is the customer's,
 * and only one of the two may be touched.
 */
export const NAMED_CUSTOMER_ROW = `<div class="MuiBox-root css-qo2t75">
  <div class="placeIcontoRight" style="display: inline-flex;">
    <div>  Anna  Lindqvist  </div>
    ${tagPopover("  Anna  Lindqvist   0 tag")}
  </div>
  <div class="MuiBox-root css-fa7ybv">
    <div class="MuiBox-root css-1ufe6cl">
      <div class="MuiBox-root css-s5zfgo"><div class="css-z1809q">
        My booking is W7HGT2QP.
      </div></div>
    </div>
  </div>
  <div class="MuiBox-root css-h2vtuw"></div>
  <div class="MuiBox-root css-0">
    <div class="MuiBox-root css-1g21ep6" data-testid="timestamp" aria-live="off"><div aria-label="07/26/26 8:51 AM" data-testid="timestamp-tooltip" locale="en-US" class=""><p class="MuiTypography-root MuiTypography-inherit css-1uk1gs8">10 minutes ago</p></div></div>
  </div>
</div>`;

/* ---------------------------- degraded variants --------------------------- */

/**
 * The agent row with the tooltip gone: the timestamp block still renders its
 * relative label, but there is no absolute time to read. Direction and text
 * must survive that.
 */
export const TOOLTIPLESS_ROW = `<div class="MuiBox-root css-10gqt5m">
  <div class="placeIcontoRight" style="display: inline-flex;">
    <div>Daniel Klemetti</div>
    ${tagPopover("Daniel Klemetti 0 tag")}
  </div>
  <div class="MuiBox-root css-fa7ybv">
    <div class="MuiBox-root css-0">
      <div class="MuiBox-root css-1tujgzb"><div class="css-z1809q">Let me have a look at that.</div></div>
    </div>
  </div>
  <div class="MuiBox-root css-1n5i6fj"></div>
  <div class="MuiBox-root css-1rc505s">${DELIVERED_CHECK}
    <div class="MuiBox-root css-1tp4s51" data-testid="timestamp" aria-live="off"><div locale="en-US" class=""><p class="MuiTypography-root MuiTypography-inherit css-1uk1gs8">10 minutes ago</p></div></div>
  </div>
</div>`;

/**
 * The customer row with a tooltip that carries a relative label instead of the
 * en-US clock. The label is still worth keeping - it is all we know about when
 * the message arrived - so the row survives with no parsed time.
 */
export const RELATIVE_TS_ROW = CUSTOMER_ROW.replace(
  'aria-label="07/26/26 8:44 AM"',
  'aria-label="18 minutes ago"'
);

/**
 * A clock reading the label pattern accepts and the calendar does not. The
 * workspace has no reason to render one; a parser that turned it into an epoch
 * anyway would date a message to a day that never happened.
 */
export const IMPOSSIBLE_TS_ROW = CUSTOMER_ROW.replace(
  'aria-label="07/26/26 8:44 AM"',
  'aria-label="13/45/26 99:99 AM"'
);

/** A row whose body rendered nothing but whitespace: no message to capture. */
export const EMPTY_TEXT_ROW = CUSTOMER_ROW.replace(
  ">Can I speak to a person?<",
  ">   <"
);

/**
 * The customer row with an inline graphic in front of what they said - an emoji
 * the workspace draws as an svg rather than a character. It carries
 * `role="img"`, the same as a link preview's media area, and it is a whole
 * sentence: a card check wide enough to catch this drops a real message.
 */
export const INLINE_IMG_ROW = CUSTOMER_ROW.replace(
  ">Can I speak to a person?<",
  '><svg role="img" aria-label="thumbs up" focusable="false" viewBox="0 0 20 20" width="16" height="16"></svg>That worked, thank you!<'
);

/**
 * The agent row with every MUI build hash renamed, which is what a CXone
 * release looks like from here. It has to parse exactly like the row it was
 * made from.
 */
export const RENAMED_HASH_ROW = `<div class="MuiBox-root css-a1b2c3d">
  <div class="placeIcontoRight" style="display: inline-flex;">
    <div>Daniel Klemetti</div>
    <div class="MuiBox-root css-e4f5g6h"><div class="MuiBox-root css-e4f5g6h" tabindex="0" aria-label="Daniel Klemetti 0 tag" role="button" data-testid="open-popover"><svg class="MuiSvgIcon-root MuiSvgIcon-fontSizeMedium css-i7j8k9l" focusable="false" aria-hidden="true" viewBox="0 0 20 18" xmlns="http://www.w3.org/2000/svg" width="18" height="14" fill="none">0</svg></div></div>
  </div>
  <div class="MuiBox-root css-m1n2o3p">
    <div class="MuiBox-root css-q4r5s6t">
      <div class="MuiBox-root css-u7v8w9x"><div class="css-y1z2a3b">Hello, you are chatting with Daniel.
Do you have a booking number I can look at?</div></div>
    </div>
  </div>
  <div class="MuiBox-root css-c4d5e6f"></div>
  <div class="MuiBox-root css-g7h8i9j"><svg class="MuiSvgIcon-root MuiSvgIcon-fontSizeMedium css-k1l2m3n" focusable="false" aria-hidden="true" viewBox=""><path fill-rule="evenodd" clip-rule="evenodd" d="M11.0791 1.08736C11.307 1.31516 11.307 1.68451 11.0791 1.91232L4.66248 8.32898C4.43467 8.55679 4.06533 8.55679 3.83752 8.32898L0.920854 5.41232C0.693049 5.18451 0.693049 4.81516 0.920854 4.58736C1.14866 4.35955 1.51801 4.35955 1.74581 4.58736L4.25 7.09155L10.2542 1.08736C10.482 0.859552 10.8513 0.859552 11.0791 1.08736Z" fill="#767676"></path></svg>
    <div class="MuiBox-root css-o4p5q6r" data-testid="timestamp" aria-live="off"><div aria-label="07/26/26 8:51 AM" data-testid="timestamp-tooltip" locale="en-US" class=""><p class="MuiTypography-root MuiTypography-inherit css-s7t8u9v">10 minutes ago</p></div></div>
  </div>
</div>`;

/* ------------------------- rows in their surroundings ---------------------- */

/**
 * The two wrappers the message list puts around every row. The observer sees
 * whichever of the three the workspace happens to hand it, so the parser has to
 * find the row body from any of them.
 */
export const OUTER_WRAPPED_CUSTOMER_ROW = `<div class="MuiBox-root css-0">
  <div class="MuiBox-root css-1sowyjy">
    ${CUSTOMER_ROW}
  </div>
</div>`;

/**
 * The nesting the workspace shipped on 2026-07-27, taken from the live page: a
 * row whose sender block sits alone inside its own wrapper, with the message,
 * the status area and the timestamp one level above it as that wrapper's
 * siblings. The release before this one put all four together (`CUSTOMER_ROW`).
 *
 * This is the shape that cost us every row on the page - the parser looked for
 * the message among the sender block's siblings, found nothing, and dropped the
 * whole transcript without a word. Both shapes are fixtures now, and the parser
 * finds the row body by walking rather than by depth, so a third one costs
 * nothing.
 */
export const DEEP_NESTED_CUSTOMER_ROW = `<div class="MuiBox-root css-0">
  <div class="MuiBox-root css-1sowyjy">
    <div class="MuiBox-root css-qo2t75">
      <div class="placeIcontoRight" style="display: inline-flex;"><div>Jeannette</div>${tagPopover("Jeannette 0 tag")}</div>
    </div>
    <div class="MuiBox-root css-fa7ybv">
      <div class="MuiBox-root css-1ufe6cl">
        <div class="MuiBox-root css-s5zfgo"><div class="css-z1809q">jag är priomedlem hur registrerar jag det </div></div>
      </div>
    </div>
    <div class="MuiBox-root css-h2vtuw"></div>
    <div class="MuiBox-root css-0">
      <div class="MuiBox-root css-1g21ep6" data-testid="timestamp" aria-live="off"><div aria-label="07/27/26 7:57 AM" data-testid="timestamp-tooltip" locale="en-US" class=""><p class="MuiTypography-root MuiTypography-inherit css-1uk1gs8">12 minutes ago</p></div></div>
    </div>
  </div>
</div>`;

/** The same nesting, outbound: the agent's own line, delivered check and all. */
export const DEEP_NESTED_AGENT_ROW = `<div class="MuiBox-root css-0">
  <div class="MuiBox-root css-1sowyjy">
    <div class="MuiBox-root css-10gqt5m">
      <div class="placeIcontoRight" style="display: inline-flex;"><div>Daniel Klemetti</div>${tagPopover("Daniel Klemetti 0 tag")}</div>
    </div>
    <div class="MuiBox-root css-fa7ybv">
      <div class="MuiBox-root css-0"><div class="MuiBox-root css-1tujgzb"><div class="css-z1809q">Hejsan du chattar med Daniel.
Om du är inloggad så kan du klicka på din profil.</div></div></div>
    </div>
    <div class="MuiBox-root css-1n5i6fj"></div>
    <div class="MuiBox-root css-1rc505s">${DELIVERED_CHECK}
      <div class="MuiBox-root css-1tp4s51" data-testid="timestamp" aria-live="off"><div aria-label="07/27/26 8:05 AM" data-testid="timestamp-tooltip" locale="en-US" class=""><p class="MuiTypography-root MuiTypography-inherit css-1uk1gs8">5 minutes ago</p></div></div>
    </div>
  </div>
</div>`;

/**
 * A bot quick-reply widget in the deep nesting: no message of its own, just the
 * buttons the customer is being offered. Nobody typed "Ja, gärnaNej, tack", so
 * storing it as a message would put words in the bot's mouth and, worse, feed
 * them to the template miner.
 */
export const QUICK_REPLY_ROW = `<div class="MuiBox-root css-0">
  <div class="MuiBox-root css-1sowyjy">
    <div class="MuiBox-root css-10gqt5m">
      <div class="placeIcontoRight" style="display: inline-flex;"><div> </div>${tagPopover("  0 tag")}</div>
    </div>
    <div class="MuiBox-root css-fa7ybv">
      <div class="MuiBox-root css-1tujgzb" style="padding: 0px; max-width: 70%;">
        <div class="MuiBox-root css-dfheg9">
          <ul class="MuiList-root MuiList-padding css-gitbx6">
            <li class="MuiListItem-root css-15rp6g4"><button class="MuiButtonBase-root MuiButton-root css-1exjcs8" type="button" disabled=""><span class="MuiTypography-root css-o3lxw9">Ja, gärna</span></button></li>
            <li class="MuiListItem-root css-15rp6g4"><button class="MuiButtonBase-root MuiButton-root css-1exjcs8" type="button" disabled=""><span class="MuiTypography-root css-o3lxw9">Nej, tack</span></button></li>
          </ul>
        </div>
      </div>
    </div>
    <div class="MuiBox-root css-1rc505s">${DELIVERED_CHECK}
      <div class="MuiBox-root css-1tp4s51" data-testid="timestamp" aria-live="off"><div aria-label="07/27/26 8:03 AM" data-testid="timestamp-tooltip" locale="en-US" class=""><p>6 minutes ago</p></div></div>
    </div>
  </div>
</div>`;

/** The aria-live region the rows are appended to: several rows, not one. */
export const MESSAGE_LIST = `<div class="MuiBox-root css-1kwf7iw" aria-live="polite">
  ${SYSTEM_BEGIN_ROW}
  ${CUSTOMER_ROW}
  <div id="dummyBottomDivScroll"></div>
</div>`;

/* ------------------------------ page context ------------------------------ */

/** The interaction header, where the contact number is rendered as text. */
export const HEADER = `<div class="MuiBox-root css-jyqpn3">
  <div class="MuiBox-root css-g56lw2">
    <div class="MuiBox-root css-1j7h0ii">
      <span class="MuiBox-root css-omrkd1"><span>
        <span class="MuiTypography-root MuiTypography-caption css-1aoq464" style="margin-top: 0.25rem; font-size: 1em; font-weight: 600; display: inline; margin-right: 0.2em;">18</span>
        <h5 class="MuiTypography-root MuiTypography-h5 css-1sim2m" style="margin-top: 0.25rem; font-size: 1em; font-weight: 600; display: inline;">Messages</h5>
      </span></span>
      <span class="MuiBox-root css-1pzdyyh">
        <span class="MuiBox-root css-vxcmzt"><p class="MuiTypography-root MuiTypography-inherit css-1uk1gs8">Private</p></span>
        <span>|</span>
        <span>#709359278306</span>
      </span>
    </div>
  </div>
</div>`;

/**
 * The workspace tab of the interaction on screen, with its own tab panel in
 * front of it: `elevated-tab-panel-709359278306` shares the tab's id prefix and
 * is not a contact number.
 */
export const SELECTED_TAB = `<div class="MuiBox-root css-0" id="elevated-tab-panel-709359278306" role="tabpanel"></div>
<button class="MuiButtonBase-root MuiTab-root MuiTab-textColorPrimary Mui-selected css-1q30vdx" tabindex="0" type="button" role="tab" aria-selected="true" id="elevated-tab-709359278306" aria-controls="elevated-tab-panel-709359278306"></button>`;

/** A second interaction's tab, sitting in the background. */
export const BACKGROUND_TAB = `<button class="MuiButtonBase-root MuiTab-root MuiTab-textColorPrimary css-1q30vdx" tabindex="-1" type="button" role="tab" aria-selected="false" id="elevated-tab-111111111111" aria-controls="elevated-tab-panel-111111111111"></button>`;

/**
 * A queue name as the workspace renders it: the name as an aria-label on a box
 * that also holds it as text. Verbatim from the rail card in the extract; the
 * vault's DOM note records the interaction's disposition block repeating the
 * queue the same way, as an aria-label.
 */
const queueTag = (queue: string) =>
  `<div class="MuiBox-root css-1xhj18k">
            <div class="MuiBox-root css-179ws4o" aria-label="${queue}" locale="en-US"><p class="MuiTypography-root MuiTypography-inherit css-1352336">${queue}</p></div>
          </div>`;

/**
 * A card in the left rail, one per assigned interaction. The queue name is on
 * the card twice - as an aria-label and as the text inside it - and the channel
 * icon's <title> is what says which kind of interaction it is.
 */
const card = (
  testId: string,
  cardId: string,
  channelId: string,
  channel: string,
  queue: string,
  age: string,
  selected = false
) => `<div class="interaction MuiBox-root css-0" role="region" data-testid="interaction-${testId}" tabindex="0" aria-haspopup="true"${selected ? ' aria-selected="true"' : ""} style="position: relative;">
  <div class="MuiPaper-root MuiPaper-elevation MuiPaper-rounded MuiPaper-elevation1 MuiCard-root ccf-interaction css-1dgr6ct" aria-label="Card" data-testid="contact-card-${cardId}" aria-labelledby="${channelId}">
    <div class="MuiBox-root css-2yplm6">
      <div class="MuiBox-root css-7l26r7">
        <div class="css-ofo63b">
          <div aria-label="Unknown" locale="en-US" class=""><p class="MuiTypography-root MuiTypography-inherit css-w5oodn">Unknown</p></div>
          ${queue ? queueTag(queue) : ""}
        </div>
      </div>
      <hr class="MuiDivider-root MuiDivider-fullWidth MuiDivider-vertical css-jphkvq" data-testid="card-divider">
      <div class="MuiBox-root css-4v5z33">
        <svg class="MuiSvgIcon-root MuiSvgIcon-fontSizeMedium css-vubbuv" focusable="false" aria-hidden="false" viewBox="0 0 25 26" id="${channelId}" aria-labelledby="${channelId}"><title id="${channelId}">${channel}</title></svg>
        <p class="MuiTypography-root MuiTypography-inherit css-1hgsmh4" aria-live="off"><span>${age}</span></p>
      </div>
    </div>
  </div>
</div>`;

/** The webchat the extract was captured from. */
export const CHAT_CARD = card(
  "f6f6da19-969a-4da2-af48-6b9e329fa219",
  "1",
  "CHAT_IB",
  "Inbound Chat",
  "SJ_CI_EN_App",
  "19 min"
);

/** An email in the same rail: a card, but not a chat. */
export const EMAIL_CARD = card(
  "b21c4f80-3a55-4f19-9d2e-1c7a55d0be31",
  "2",
  "EMAIL_IB",
  "Inbound Email",
  "SJ_EI_EVF_Merkostnad",
  "9 days"
);

/** A second webchat, so which of the two is being viewed is a real question. */
export const SECOND_CHAT_CARD = card(
  "0c9d4a72-7e18-4b6f-8a01-5f3b2d9c4e77",
  "3",
  "CHAT_IB",
  "Inbound Chat",
  "SJ_CI_SE_App",
  "4 min"
);

/**
 * The same second webchat, marked as the one on screen. Made up: the one real
 * capture of the rail has no marker on the card being viewed, so this only
 * holds the parser to a marker CXone might ship, not to one it has.
 */
export const SELECTED_CHAT_CARD = card(
  "0c9d4a72-7e18-4b6f-8a01-5f3b2d9c4e77",
  "3",
  "CHAT_IB",
  "Inbound Chat",
  "SJ_CI_SE_App",
  "4 min",
  true
);

/** A webchat card that rendered without its queue name. */
export const QUEUELESS_CHAT_CARD = card(
  "f6f6da19-969a-4da2-af48-6b9e329fa219",
  "1",
  "CHAT_IB",
  "Inbound Chat",
  "",
  "19 min"
);

/**
 * The transcript panel. Its `data-testid` starts with `interaction-` too, so it
 * is the thing most likely to be mistaken for a card in the rail.
 */
export const TRANSCRIPT_PANEL = `<div class="MuiBox-root css-18vl464" data-testid="interaction-space" id="interaction-space">
  <div class="MuiPaper-root MuiPaper-elevation MuiPaper-rounded MuiPaper-elevation0 MuiAlert-root MuiAlert-outlinedError MuiAlert-outlined css-1ojoqv9" role="alert">
    <div class="MuiAlert-message css-1xsto0d"><h6 class="MuiTypography-root MuiTypography-subtitle2 css-16x8xo4" aria-label="You are viewing a closed interaction" style="padding-right: 2px;">You are viewing a closed interaction</h6></div>
  </div>
  ${HEADER}
  ${MESSAGE_LIST}
</div>`;

/**
 * The interaction's disposition block, carrying its queue. Not in the extract,
 * which trims it away: the vault's DOM note is the record that it exists and
 * repeats the queue as an aria-label, and this is built to that description
 * from the queue markup the extract does have. Where in the interaction the
 * real one renders is not known - the reader searches rather than assuming.
 */
export const dispositionBlock = (queue: string) =>
  `<div class="MuiBox-root css-0">
  ${queueTag(queue)}
</div>`;

/** The transcript panel with an English disposition block rendered inside it. */
export const EN_DISPOSITION_PANEL = TRANSCRIPT_PANEL.replace(
  HEADER,
  `${HEADER}\n  ${dispositionBlock("SJ_CI_EN_App")}`
);
