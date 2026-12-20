import { describe, expect, it } from "vitest";
import { createSjRagClient } from "./sjRagClient";
import { REQUIRED_FEATURES, type RagAnswer, type RagEvent } from "./types";

// The client against a real sj-rag, end to end. Opt-in: it only runs with
// SJRAG_URL (and SJRAG_KEY) set, and it costs GPU time - point it at a
// throwaway instance started for the purpose, never at the user's own server:
//
//   SJRAG_URL=http://127.0.0.1:8799 SJRAG_KEY=... npx vitest run src/assist/sjRagClient.integration.test.ts
//
// The tests share one client and run in order: the follow-up and the feedback
// need the first answer.

const url = process.env.SJRAG_URL;
const key = process.env.SJRAG_KEY ?? "";

/** An agentic answer searches, reads and writes; give it the client's own limit. */
const ANSWER_MS = 240_000;

describe.skipIf(!url)("sj-rag, live", () => {
  const client = createSjRagClient({ baseUrl: url ?? "", apiKey: key });
  let first: RagAnswer | null = null;

  it("reports the features the panel needs", async () => {
    const caps = await client.health();
    expect(caps.ok).toBe(true);
    for (const feature of REQUIRED_FEATURES) expect(caps.features).toContain(feature);
  });

  it("accepts the key", async () => {
    await expect(client.checkKey()).resolves.toBeUndefined();
  });

  it("rejects a wrong key", async () => {
    const wrong = createSjRagClient({ baseUrl: url ?? "", apiKey: key + "-wrong" });
    await expect(wrong.checkKey()).rejects.toMatchObject({ info: { kind: "unauthorized" } });
  });

  it(
    "streams an answer, status first, with a copy-safe body",
    async () => {
      const events: RagEvent[] = [];
      first = await client.ask({
        question: "Kan jag avboka min resa?",
        history: [],
        onEvent: (event) => events.push(event),
      });

      expect(events[0]?.type).toBe("status");
      expect(events.at(-1)?.type).toBe("done");
      expect(first.id).toBeTruthy();
      expect(typeof first.answerBody).toBe("string");
      expect(first.answerBody.length).toBeGreaterThan(0);
      expect(first.answerBody).not.toMatch(/^(Källor|Sources):/m);
      expect(first.internalNote === null || typeof first.internalNote === "string").toBe(true);
      for (const source of first.sources) expect(typeof source.internal).toBe("boolean");
    },
    ANSWER_MS
  );

  it(
    "answers a follow-up with the thread as history",
    async () => {
      expect(first).not.toBeNull();
      const followUp = await client.ask({
        question: "Och om jag har en ombokningsbar biljett?",
        history: [{ question: "Kan jag avboka min resa?", answer: first!.answer }],
      });
      expect(followUp.id).toBeTruthy();
      expect(followUp.answerBody.length).toBeGreaterThan(0);
    },
    ANSWER_MS
  );

  it(
    "rephrases Swedish into English",
    async () => {
      const result = await client.rephrase({
        text: "Hej! Din bokning ABC1234 är nu avbokad och pengarna kommer tillbaka inom 5 dagar.",
        target: "en",
        style: "polish",
      });
      expect(result.text.length).toBeGreaterThan(0);
      expect(result.text).toContain("ABC1234");
      expect(result.timing.totalMs).toBeGreaterThanOrEqual(0);
    },
    90_000
  );

  it("takes feedback on the answer, and takes it back", async () => {
    expect(first).not.toBeNull();
    await expect(client.feedback(first!.id, 1)).resolves.toBeUndefined();
    await expect(client.feedback(first!.id, 0)).resolves.toBeUndefined();
  });
});
