// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

const firebase = vi.hoisted(() => ({
  signInWithEmailAndPassword: vi.fn(),
  createUserWithEmailAndPassword: vi.fn(),
  signInWithPopup: vi.fn(),
  GoogleAuthProvider: class {},
}));
vi.mock("firebase/auth", () => firebase);
vi.mock("../../services/firebase", () => ({ auth: "auth" }));

import { SignIn } from "./SignIn";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
const onDone = vi.fn();
const onCancel = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  act(() => root.render(<SignIn onDone={onDone} onCancel={onCancel} />));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const type = (selector: string, value: string) =>
  act(async () => {
    const input = host.querySelector<HTMLInputElement>(selector)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const press = (text: string, index = 0) =>
  act(async () => [...host.querySelectorAll("button")].filter((b) => b.textContent === text)[index].click());
const alertText = () => host.querySelector('[role="alert"]')?.textContent;

describe("SignIn", () => {
  it("signs in with the same call as before, and says when it is done", async () => {
    await type("[type=email]", " elin@example.com ");
    await type("[type=password]", "hemligt");
    await press("Logga in");
    expect(firebase.signInWithEmailAndPassword).toHaveBeenCalledWith("auth", "elin@example.com", "hemligt");
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("creates an account", async () => {
    await press("Skapa konto");
    await type("[type=email]", "elin@example.com");
    await type("[type=password]", "hemligt");
    await press("Skapa konto");
    expect(firebase.createUserWithEmailAndPassword).toHaveBeenCalledTimes(1);
    expect(firebase.signInWithEmailAndPassword).not.toHaveBeenCalled();
  });

  it("starts on a new account when asked to", async () => {
    act(() => root.unmount());
    root = createRoot(host);
    act(() => root.render(<SignIn isNew onDone={onDone} onCancel={onCancel} />));
    expect(host.querySelector("h2")!.textContent).toBe("Skapa konto");
    expect(host.querySelector("[type=password]")!.getAttribute("autocomplete")).toBe("new-password");
  });

  it.each([
    ["auth/invalid-credential", "Fel e-post eller lösenord."],
    ["auth/something-new", "Det gick inte. Försök igen."],
    ["auth/popup-closed-by-user", undefined],
  ])("stays open after %s", async (code, message) => {
    firebase.signInWithPopup.mockRejectedValueOnce(Object.assign(new Error(code), { code }));
    await press("Google");
    expect(alertText()).toBe(message);
    expect(onDone).not.toHaveBeenCalled();
    expect([...host.querySelectorAll("button")].some((b) => b.disabled)).toBe(false);
  });

  it("can be left", async () => {
    await press("Avbryt");
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
