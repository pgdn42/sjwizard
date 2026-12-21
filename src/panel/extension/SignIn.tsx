import { useState, type FormEvent } from "react";
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  signInWithPopup,
} from "firebase/auth";
import { auth } from "../../services/firebase";
import type { SignInProps } from "../ports";
import "./signin.css";

const PROBLEMS: Record<string, string> = {
  "auth/invalid-credential": "Fel e-post eller lösenord.",
  "auth/user-not-found": "Fel e-post eller lösenord.",
  "auth/wrong-password": "Fel e-post eller lösenord.",
  "auth/invalid-email": "E-postadressen ser inte rätt ut.",
  "auth/email-already-in-use": "Det finns redan ett konto med den e-postadressen.",
  "auth/weak-password": "Lösenordet måste ha minst 6 tecken.",
  "auth/too-many-requests": "För många försök. Vänta en stund och försök igen.",
  "auth/network-request-failed": "Ingen internetanslutning.",
  "auth/popup-blocked": "Webbläsaren blockerade Googles fönster. Tillåt popup-fönster och försök igen.",
  // Closed by the user, who knows.
  "auth/popup-closed-by-user": "",
  "auth/cancelled-popup-request": "",
};

const problemOf = (error: unknown): string =>
  PROBLEMS[(error as { code?: string } | null)?.code ?? ""] ?? "Det gick inte. Försök igen.";

export function SignIn({ isNew: startsNew = false, onDone, onCancel }: SignInProps) {
  const [isNew, setIsNew] = useState(startsNew);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async (signIn: () => Promise<unknown>) => {
    setProblem("");
    setBusy(true);
    try {
      await signIn();
    } catch (error) {
      setProblem(problemOf(error));
      setBusy(false);
      return;
    }
    onDone();
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const start = isNew ? createUserWithEmailAndPassword : signInWithEmailAndPassword;
    void run(() => start(auth, email.trim(), password));
  };

  const action = isNew ? "Skapa konto" : "Logga in";

  return (
    <form className="s-form" onSubmit={submit}>
      <h2 className="s-title">{action}</h2>
      <div className="s-fields">
        <label className="s-field">
          <span>E-post</span>
          <input
            type="email"
            autoComplete="email"
            autoFocus
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label className="s-field">
          <span>Lösenord</span>
          <input
            type="password"
            autoComplete={isNew ? "new-password" : "current-password"}
            required
            minLength={isNew ? 6 : undefined}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
      </div>
      {problem && (
        <p className="s-problem" role="alert">
          {problem}
        </p>
      )}
      <div className="s-row">
        <button type="submit" className="s-main" disabled={busy}>
          {action}
        </button>
        <button
          type="button"
          className="s-other"
          disabled={busy}
          onClick={() => void run(() => signInWithPopup(auth, new GoogleAuthProvider()))}
        >
          Google
        </button>
      </div>
      <div className="s-row s-foot">
        <button
          type="button"
          className="s-word"
          disabled={busy}
          onClick={() => {
            setIsNew(!isNew);
            setProblem("");
          }}
        >
          {isNew ? "Logga in" : "Skapa konto"}
        </button>
        <button type="button" className="s-word" onClick={onCancel}>
          Avbryt
        </button>
      </div>
    </form>
  );
}
