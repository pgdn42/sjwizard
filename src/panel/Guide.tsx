import { useEffect, useId, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { clamp, lookOf, useFollow } from "./follow";
import { GUIDE_STEPS } from "./ports";

interface SpotlightProps {
  /** Its place in GUIDE_STEPS. */
  step: number;
  /** Also called when there is nothing on screen to point at. */
  onNext(): void;
  onSkip(): void;
}

interface Place {
  // The target, with a little air around it.
  left: number;
  top: number;
  right: number;
  bottom: number;
  // The bubble, and the arrow's place along its edge.
  x: number;
  y: number;
  arrow: number;
  side: "below" | "above" | "over";
}

const AIR = 3;
const EDGE = 8;
const ARROW = 10;
const targetOf = (step: number) => document.querySelector(`[data-guide="${GUIDE_STEPS[step].target}"]`);

/** The part of the target that is on screen: what a scrolled parent hides is not. */
function visibleRect(target: Element) {
  let { left, top, right, bottom } = target.getBoundingClientRect();
  for (let parent = target.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    if (getComputedStyle(parent).overflowY === "visible") continue;
    const box = parent.getBoundingClientRect();
    left = Math.max(left, box.left);
    top = Math.max(top, box.top);
    right = Math.min(right, box.right);
    bottom = Math.min(bottom, box.bottom);
  }
  return { left, top, right: Math.max(left, right), bottom: Math.max(top, bottom) };
}

function placeBy(target: Element, bubble: HTMLElement): Place {
  const { innerWidth: width, innerHeight: height } = window;
  const seen = visibleRect(target);
  const left = Math.round(clamp(seen.left - AIR, 0, width));
  const right = Math.round(clamp(seen.right + AIR, 0, width));
  const top = Math.round(clamp(seen.top - AIR, 0, height));
  const bottom = Math.round(clamp(seen.bottom + AIR, 0, height));

  const { offsetWidth, offsetHeight } = bubble;
  const middle = (left + right) / 2;
  const x = Math.round(clamp(middle - offsetWidth / 2, EDGE, Math.max(EDGE, width - offsetWidth - EDGE)));
  const arrow = Math.round(clamp(middle - x, 16, Math.max(16, offsetWidth - 16)));

  const at = { left, top, right, bottom, x, arrow };
  if (bottom + ARROW + offsetHeight + EDGE <= height) return { ...at, side: "below", y: bottom + ARROW };
  if (top - ARROW - offsetHeight >= EDGE) return { ...at, side: "above", y: top - ARROW - offsetHeight };
  return { ...at, side: "over", y: Math.max(EDGE, height - offsetHeight - EDGE) };
}

// The scrim has a hole in it. A clipped-away part does not catch clicks either,
// which is what leaves the target usable.
const withHole = ({ left, top, right, bottom }: Place) =>
  `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${left}px ${top}px, ${left}px ${bottom}px, ${right}px ${bottom}px, ${right}px ${top}px, ${left}px ${top}px)`;

/** One step of the guide: everything dimmed but the thing it is about. */
export function Spotlight({ step, onNext, onSkip }: SpotlightProps) {
  const bubble = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const missed = useRef<number | null>(null);
  const textId = useId();
  const isLast = step === GUIDE_STEPS.length - 1;

  useLayoutEffect(() => {
    targetOf(step)?.scrollIntoView?.({ block: "nearest" });
    button.current?.focus({ preventScroll: true });
  }, [step]);

  const place = useFollow(() => {
    const target = targetOf(step);
    if (target && bubble.current) return { ...placeBy(target, bubble.current), ...lookOf(target) };
    if (!target && missed.current !== step) {
      missed.current = step;
      onNext();
    }
    return null;
  });

  // Ahead of everybody else, so that Escape ends the guide and nothing more.
  const skip = useRef(onSkip);
  skip.current = onSkip;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      skip.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // Outside the panel, where no parent can clip it or lie on top of it.
  return createPortal(
    <div className="e-guide" data-theme={place?.theme} style={{ fontFamily: place?.font }}>
      <div className="e-scrim" style={place ? { clipPath: withHole(place) } : undefined} />
      {place && (
        <div
          className="e-ring"
          style={{
            left: place.left,
            top: place.top,
            width: place.right - place.left,
            height: place.bottom - place.top,
          }}
        />
      )}
      <div
        ref={bubble}
        className={`e-bubble e-${place?.side ?? "below"}`}
        role="dialog"
        aria-label="Guide"
        aria-describedby={textId}
        style={{ left: place?.x ?? EDGE, top: place?.y ?? EDGE }}
      >
        <span className="e-arrow" style={{ left: place?.arrow ?? 16 }} />
        <p id={textId}>{GUIDE_STEPS[step].text}</p>
        <div className="e-bubble-row">
          <span className="e-count">
            {step + 1} av {GUIDE_STEPS.length}
          </span>
          {!isLast && (
            <button type="button" className="e-skip" onClick={onSkip}>
              Hoppa över
            </button>
          )}
          <button type="button" ref={button} className="e-next" onClick={onNext}>
            {isLast ? "Klar" : "Nästa"}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
