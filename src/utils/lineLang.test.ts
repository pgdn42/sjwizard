import { describe, expect, it } from "vitest";
import { guessLineLang } from "./lineLang";

// Lines of the kind SJ agents actually send, in both languages. The guess only
// has to be right when it answers; answering "don't know" for a line that
// carries no language is the other half of being right.

describe("guessLineLang", () => {
  it.each([
    "Tack för att du kontaktade SJ!",
    "Hej och välkommen till SJ kundservice!",
    "Ett ögonblick så ska jag kolla det åt dig.",
    "Kan du skicka ditt bokningsnummer?",
    "Jag har nu bokat om din resa till 14:05.",
    "Ha en fin dag!",
    "Finns det något mer jag kan hjälpa till med?",
    "Tack!",
    "Hej!",
  ])("reads %j as Swedish", (line) => {
    expect(guessLineLang(line)).toBe("se");
  });

  it.each([
    "Thank you for contacting SJ, have a nice day!",
    "Is there anything else I can help you with today?",
    "Could you send me your booking number?",
    "One moment please, I will check that for you.",
    "I have now rebooked your trip to 14:05.",
    "Your ticket has been refunded.",
    "Have a nice day!",
    "Thanks!",
    "Hi!",
  ])("reads %j as English", (line) => {
    expect(guessLineLang(line)).toBe("en");
  });

  it("is not tipped by a Swedish name in an English line", () => {
    expect(guessLineLang("Thank you Göran, your booking ABC1234 is confirmed.")).toBe("en");
    expect(guessLineLang("Hi Åsa, thanks for waiting!")).toBe("en");
  });

  it("reads a Swedish line with a name and a booking number as Swedish", () => {
    expect(guessLineLang("Tack Anna, din bokning ABC1234 är klar.")).toBe("se");
  });

  it("leaves a line that does not say to the caller", () => {
    for (const line of ["", "OK", "ABC1234", "14:05", "SJ", "👍", "Anna!"]) {
      expect(guessLineLang(line)).toBeUndefined();
    }
  });

  it("leaves an evenly mixed line to the caller", () => {
    expect(guessLineLang("Hej! Hello!")).toBeUndefined();
  });

  it("reads a decomposed ä the same as a composed one", () => {
    // Decomposed, the vowel is the only Swedish signal: left unnormalized it
    // would split the word in two, with no ä in either half.
    expect(guessLineLang("Välkommen!".normalize("NFD"))).toBe("se");
  });

  it("does not read a capitalized name with å/ä/ö as Swedish", () => {
    expect(guessLineLang("Hi Björn!")).toBe("en");
    expect(guessLineLang("Hello Åsa")).toBe("en");
    expect(guessLineLang("Your train to Göteborg is on time.")).toBe("en");
  });

  it("still reads a line-initial å/ä/ö word as Swedish", () => {
    expect(guessLineLang("Välkommen!")).toBe("se");
    expect(guessLineLang("Förstått!")).toBe("se");
  });
});
