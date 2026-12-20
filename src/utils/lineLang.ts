// Which language one line of agent text is written in, read off the text.
//
// The capture knows a conversation's language only from its queue name, and a
// queue name is a routing decision, not a transcript: an English-speaking
// customer can land on a Swedish queue and be answered in English, and a queue
// the parser cannot read says nothing at all. When a line is promoted, the slot
// it lands in decides which chats the template will ever complete in - so the
// line itself is asked first, and the queue only when the line will not say.
//
// The reading is deliberately small: a handful of words that are common in one
// language and all but absent from the other, plus the Swedish vowels. It is
// not trying to classify prose. Agent lines are short and formulaic, and what
// matters is that it answers only when it is sure, and otherwise stays out of
// the way of the queue name.
//
// Pure, and imports nothing, so the page can use it without any of it ending up
// near a content-script bundle.

import type { ChatLang } from "../content/capture/types";

/**
 * Words that mark a line as Swedish. Left out on purpose: `i` (the English
 * pronoun), `in`, `man`, `all` and `be` - each of them is ordinary in both
 * languages and would count for whichever side it was put on.
 */
const SWEDISH = new Set([
  "och", "att", "det", "den", "de", "är", "jag", "du", "dig", "mig", "har",
  "inte", "för", "med", "tack", "hej", "vi", "kan", "din", "ditt", "dina",
  "på", "som", "en", "ett", "till", "om", "av", "så", "nu", "här", "eller",
  "men", "också", "ska", "vill", "bara", "ha", "fin", "dag", "gärna", "bra",
  "vad", "hur", "var", "vår", "ni", "er", "era", "resa", "bokning", "biljett",
  "ingen", "inget", "något", "någon", "mer", "får", "kolla",
]);

/**
 * Words that mark a line as English. `a` and `I` are out for being single
 * letters that a booking reference or an initial can produce as easily as a
 * sentence can.
 */
const ENGLISH = new Set([
  "the", "and", "you", "your", "to", "is", "are", "we", "can", "thank",
  "thanks", "hi", "hello", "please", "for", "with", "of", "it", "this",
  "that", "have", "has", "will", "would", "could", "not", "my", "me", "our",
  "us", "on", "at", "from", "if", "any", "anything", "else", "help", "sorry",
  "today", "just", "moment", "wait", "waiting", "what", "how", "do", "does",
  "an", "was", "there", "here", "booking", "ticket", "refund", "trip", "nice",
  "day", "welcome", "again", "one",
]);

/**
 * Å, ä or ö anywhere in a word is Swedish, whatever the word is - unless the
 * word is capitalized past the start of the line. That is a name far more
 * often than it is Swedish prose: "Hi Björn!" greets a customer in English,
 * and "your train to Göteborg" is an English sentence about a Swedish place.
 */
const SWEDISH_VOWEL = /[åäö]/;

const capitalized = (word: string): boolean =>
  word !== word.toLowerCase() && word[0] === word[0].toUpperCase();

/**
 * The language a line of agent text is written in, or undefined when it does
 * not clearly say. A word counts once for at most one side. The winner has to
 * have at least one word and at least twice the other side's count - so a
 * Swedish name in an English sentence does not tip it, and a line that is
 * nothing but a booking number, a time or `OK` is left to the queue.
 */
export function guessLineLang(text: string): ChatLang | undefined {
  const words = text.normalize("NFC").match(/\p{L}+/gu) ?? [];

  let se = 0;
  let en = 0;
  words.forEach((raw, position) => {
    const word = raw.toLowerCase();
    const vowel =
      SWEDISH_VOWEL.test(word) && (position === 0 || !capitalized(raw));
    if (SWEDISH.has(word) || vowel) se += 1;
    else if (ENGLISH.has(word)) en += 1;
  });

  if (se > 0 && se >= 2 * en) return "se";
  if (en > 0 && en >= 2 * se) return "en";
  return undefined;
}
