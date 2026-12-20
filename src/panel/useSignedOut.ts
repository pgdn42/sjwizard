import { useEffect, useState } from "react";
import type { Backend } from "./ports";

/**
 * Whether to remind somebody that the account is out of reach. The panel works
 * all the same, so the reminder can be closed; it comes back with the panel, or
 * with the next time the sign-in is lost.
 */
export function useSignedOut(backend: Backend) {
  const [signedOut, setSignedOut] = useState(false);
  const [closed, setClosed] = useState(false);

  useEffect(
    () =>
      backend.storage?.watch(({ mode, signedIn }) => {
        const out = mode === "account" && !signedIn;
        setSignedOut(out);
        if (!out) setClosed(false);
      }),
    [backend]
  );

  return { remind: signedOut && !closed, close: () => setClosed(true) };
}
