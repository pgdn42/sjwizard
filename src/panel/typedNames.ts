import { useEffect, useState } from "react";

export const DEMO_NAMES = ["Elin", "Omar", "Sara", "Johan", "Fatima", "Erik", "Amina", "Lars"];

const START_MS = 500;
const TYPE_MS = 110;
const DELETE_MS = 55;
const READ_MS = 1700;
const BETWEEN_MS = 350;
/** Without typing the name only changes, slowly enough not to catch the eye. */
const STILL_MS = 5000;

const REDUCED = "(prefers-reduced-motion: reduce)";

function useReducedMotion(): boolean {
  // Absent in jsdom, and then there is nobody to spare the motion.
  const [query] = useState(() => window.matchMedia?.(REDUCED) ?? null);
  const [reduced, setReduced] = useState(query?.matches ?? false);
  useEffect(() => {
    if (!query) return;
    const update = () => setReduced(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, [query]);
  return reduced;
}

/** Names typed out, read and deleted one after the other for as long as `running`. */
export function useTypedNames(running: boolean): { name: string; typing: boolean } {
  const reduced = useReducedMotion();
  const [name, setName] = useState("");

  useEffect(() => {
    if (!running) return;
    let timer: ReturnType<typeof setTimeout>;
    let index = 0;
    let length = 0;
    let deleting = false;

    const typeOn = () => {
      const whole = DEMO_NAMES[index % DEMO_NAMES.length];
      length += deleting ? -1 : 1;
      setName(whole.slice(0, length));
      let wait = deleting ? DELETE_MS : TYPE_MS;
      if (!deleting && length === whole.length) {
        deleting = true;
        wait = READ_MS;
      } else if (deleting && length === 0) {
        deleting = false;
        index += 1;
        wait = BETWEEN_MS;
      }
      timer = setTimeout(typeOn, wait);
    };
    const change = () => {
      setName(DEMO_NAMES[index % DEMO_NAMES.length]);
      index += 1;
      timer = setTimeout(change, STILL_MS);
    };

    if (reduced) {
      change();
    } else {
      setName("");
      timer = setTimeout(typeOn, START_MS);
    }
    return () => clearTimeout(timer);
  }, [running, reduced]);

  return { name: running ? name : "", typing: running && !reduced };
}
