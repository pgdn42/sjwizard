import { useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { morph } from "./dom";
import { ErrorScreen } from "./ErrorScreen";
import { DEFAULT_THEME, THEMES, type Backend, type Platform, type Session } from "./ports";
import { SignInSheet } from "./SignInSheet";
import { useForms } from "./useForms";
import { useSettings } from "./useSettings";
import { useSignedOut } from "./useSignedOut";
import { useChatMirror, useTemplates } from "./useTemplates";
import { Welcome } from "./Welcome";
import { Workspace } from "./Workspace";
import { Icon } from "./icons";
import "./themes.css";
import "./panel.css";

const THEME_KEY = "sjwizard:theme";
// Read before anything else is, so that a light panel does not open with a dark flash.
const lastTheme = () => {
  try {
    return localStorage.getItem(THEME_KEY) ?? undefined;
  } catch {
    return undefined;
  }
};

const known = (theme: string | undefined) => (THEMES.some((t) => t.id === theme) ? theme! : DEFAULT_THEME);

interface PanelProps {
  backend: Backend;
  platform: Platform;
}

export function Panel(props: PanelProps) {
  return (
    <ErrorScreen>
      <WholePanel {...props} />
    </ErrorScreen>
  );
}

function WholePanel({ backend, platform }: PanelProps) {
  /** Null until one is known. Signing out keeps the uid, and then nothing here changes. */
  const [session, setSession] = useState<Session | null>(null);
  useEffect(() => backend.watchSession(setSession), [backend]);
  const uid = session?.uid ?? null;

  const store = useSettings(uid, backend, platform.kind);
  const { settings, status } = store;
  const templates = useTemplates(uid, backend, settings.chatTemplateOrder);
  // Kept here, above the session, so that a case survives a change of account.
  const forms = useForms(platform);

  const userName = settings.userName ?? "";
  const ctx = useMemo(() => ({ forms: forms.forms, userName }), [forms.forms, userName]);
  useChatMirror(platform, status === "ready" ? templates.chat : null, ctx);

  const [tryingTheme, setTryingTheme] = useState<string | null>(null);
  const [openingTheme] = useState(lastTheme);
  // Only the first visit tries themes. An account signed in to from there has its own.
  const trying = status === "ready" && settings.welcomed !== false ? null : tryingTheme;
  const theme = known(trying ?? (status === "ready" ? settings.theme : openingTheme));
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    if (status !== "ready") return;
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // It is only for the next opening.
    }
  }, [theme, status]);

  const signedOut = useSignedOut(backend);
  const [signingIn, setSigningIn] = useState<{ isNew: boolean } | null>(null);
  const { SignIn } = backend;
  const openSignIn = () => setSigningIn({ isNew: false });

  /** Who left the first visit to sign in, and from where. */
  const [joining, setJoining] = useState<{ from: string; userName: string } | null>(null);
  const joined = joining !== null && status === "ready" && uid !== joining.from;
  // A new account has seen the first visit already, up to its last button.
  const goesOn = joined && settings.welcomed === false && joining.userName !== "";
  useEffect(() => {
    if (!joined) return;
    if (goesOn) store.savePreferences({ userName: joining.userName, theme, welcomed: true });
    setJoining(null);
    setTryingTheme(null);
    // Once, when the account is there.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [joined]);

  /** The first visit is turning into the panel. */
  const [morphing, setMorphing] = useState(false);
  /** The first visit went on in the slim window, and the guide with it. */
  const [wentSlim, setWentSlim] = useState(false);

  let page: ReactNode;
  if (!session || status === "loading" || goesOn) {
    page = (
      <div className="p-screen" role="status">
        Laddar…
      </div>
    );
  } else if (status === "error") {
    // Never the standard buttons instead: they would look like the user's own had vanished.
    page = (
      <div className="p-screen" role="alert">
        <p>Det gick inte att hämta dina knappar och mallar, men de finns kvar.</p>
        <button type="button" className="p-retry" onClick={store.retry}>
          Försök igen
        </button>
        {signedOut.remind && SignIn && (
          <button type="button" className="p-retry" onClick={openSignIn}>
            Logga in
          </button>
        )}
      </div>
    );
  } else if (settings.welcomed === false) {
    page = (
      <Welcome
        platform={platform}
        theme={theme}
        onTheme={setTryingTheme}
        onSignIn={
          SignIn && !session.email
            ? ({ isNew, userName }) => {
                setJoining({ from: session.uid, userName });
                setSigningIn({ isNew });
              }
            : undefined
        }
        onDone={(result) => {
          const finish = () => {
            store.savePreferences({ userName: result.userName, theme, welcomed: true });
            setTryingTheme(null);
          };
          if (result.slimWindow) {
            // At once: the new window has to find it saved, and only opens on a click.
            finish();
            setWentSlim(true);
            platform.openSlimWindow?.();
            return;
          }
          setMorphing(true);
          void morph(finish).then(() => setMorphing(false));
        }}
      />
    );
  } else {
    page = (
      <Workspace
        key={session.uid}
        backend={backend}
        platform={platform}
        session={session}
        store={store}
        templates={templates}
        forms={forms}
        ctx={ctx}
        onSignIn={openSignIn}
        settled={!morphing && !signingIn && !wentSlim}
        reminder={
          signedOut.remind && (
            <div className="p-reminder" role="note">
              <span>Du är utloggad. Ändringar sparas bara här.</span>
              {SignIn && (
                <button type="button" className="p-word is-accent" onClick={openSignIn}>
                  Logga in
                </button>
              )}
              <button type="button" className="p-tool" aria-label="Stäng" title="Stäng" onClick={signedOut.close}>
                <Icon name="close" size={12} />
              </button>
            </div>
          )
        }
      />
    );
  }

  return (
    <>
      {page}
      {signingIn && SignIn && (
        <SignInSheet
          SignIn={SignIn}
          isNew={signingIn.isNew}
          onDone={() => setSigningIn(null)}
          onClose={() => {
            setSigningIn(null);
            setJoining(null);
          }}
        />
      )}
    </>
  );
}
