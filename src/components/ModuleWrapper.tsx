import React, { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { ModuleSpan } from "../types";

/** The gap between modules, in px. The panel's container and the spans share it. */
export const MODULE_GAP = 5;

/**
 * Each span's width as a share of the row, less its part of the gaps, so that
 * N modules of 1/N fill exactly one row: two halves leave room for one gap,
 * three thirds for two.
 */
export const SPAN_BASIS: Record<ModuleSpan, string> = {
  full: "100%",
  "1/2": `calc((100% - ${MODULE_GAP}px) / 2)`,
  "1/3": `calc((100% - ${2 * MODULE_GAP}px) / 3)`,
  "2/3": `calc((200% - ${MODULE_GAP}px) / 3)`,
};

/** The width menu's choices, in the order it lists them. */
export const SPAN_OPTIONS: { span: ModuleSpan; label: string }[] = [
  { span: "full", label: "Full" },
  { span: "1/2", label: "½" },
  { span: "1/3", label: "⅓" },
  { span: "2/3", label: "⅔" },
];

interface ModuleWrapperProps {
  id: string;
  title?: string;
  children: React.ReactNode;
  isCollapsed?: boolean;
  onToggleCollapse: (id: string, collapsed: boolean) => void;
  span?: ModuleSpan;
  onSpanChange?: (id: string, span: ModuleSpan) => void;
  height?: string | number;
  /** Fires when the height changes; the width comes from the span and is reported only for the record. */
  onResizeEnd?: (id: string, width: string, height: string) => void;
  onRemove?: (id: string) => void;
}

/**
 * The ⇔ button and its menu of spans. The menu is portalled to the body with
 * a fixed position, so a short module's overflow cannot clip it. React still
 * bubbles its events through the module, so everything in it stops pointerdown
 * and keydown before they reach the drag listeners.
 */
function SpanControl({
  span,
  onChange,
}: {
  span: ModuleSpan;
  onChange: (span: ModuleSpan) => void;
}) {
  const [menuPos, setMenuPos] = useState<{ top: number; right: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const isOpen = menuPos !== null;

  useEffect(() => {
    if (!isOpen) return;
    // Capture phase: the module's own buttons stop pointerdown on the way up,
    // and a click on one of them still counts as outside.
    const onPointerDown = (e: Event) => {
      const target = e.target as Node | null;
      if (target && (buttonRef.current?.contains(target) || menuRef.current?.contains(target))) return;
      setMenuPos(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuPos(null);
    };
    // The menu is placed once, so it closes rather than float away from its button.
    const close = () => setMenuPos(null);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [isOpen]);

  const toggle = () => {
    if (isOpen || !buttonRef.current) {
      setMenuPos(null);
      return;
    }
    const rect = buttonRef.current.getBoundingClientRect();
    setMenuPos({ top: rect.bottom + 4, right: window.innerWidth - rect.right });
  };

  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  const menuStyle: React.CSSProperties = {
    position: "fixed",
    top: menuPos?.top,
    right: menuPos?.right,
    zIndex: 2100,
    display: "flex",
    flexDirection: "column",
    minWidth: "72px",
    padding: "4px",
    backgroundColor: "var(--color-containerbg, #242424)",
    border: "1px solid var(--color-border, #4d4441)",
    borderRadius: "var(--border-radius)",
    boxShadow: "0 4px 12px rgba(0, 0, 0, 0.5)",
  };

  const itemStyle = (current: boolean): React.CSSProperties => ({
    display: "flex",
    justifyContent: "space-between",
    gap: "8px",
    padding: "4px 8px",
    border: "none",
    borderRadius: "4px",
    background: current ? "var(--color-primary-hover, rgba(184, 78, 38, 0.27))" : "transparent",
    color: current ? "var(--color-primary)" : "var(--color-text, inherit)",
    fontWeight: current ? "bold" : "normal",
    cursor: "pointer",
    textAlign: "left",
  });

  return (
    <>
      <button
        ref={buttonRef}
        className="button-svg"
        title="Width"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        onClick={(e) => { e.stopPropagation(); toggle(); }}
        onPointerDown={stop}
        onKeyDown={stop}
      >
        <span style={{ fontSize: "1.0em" }}>&#x21D4;</span>
      </button>
      {isOpen && createPortal(
        <div ref={menuRef} role="menu" aria-label="Width" style={menuStyle} onPointerDown={stop} onKeyDown={stop}>
          {SPAN_OPTIONS.map((option) => {
            const current = option.span === span;
            return (
              <button
                key={option.span}
                role="menuitemradio"
                aria-checked={current}
                style={itemStyle(current)}
                onClick={(e) => {
                  e.stopPropagation();
                  setMenuPos(null);
                  if (!current) onChange(option.span);
                }}
              >
                <span>{option.label}</span>
                <span aria-hidden="true">{current ? "✓" : ""}</span>
              </button>
            );
          })}
        </div>,
        document.body
      )}
    </>
  );
}

export function ModuleWrapper({
  id,
  title,
  children,
  isCollapsed = false,
  onToggleCollapse,
  span = "full",
  onSpanChange,
  height,
  onResizeEnd,
  onRemove,
}: ModuleWrapperProps) {
  const {
    attributes,
    listeners,
    setNodeRef: setDndRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });

  const containerRef = useRef<HTMLDivElement | null>(null);

  const setNodeRef = (node: HTMLDivElement | null) => {
    setDndRef(node);
    containerRef.current = node;
  };

  const [isFullscreen, setIsFullscreen] = useState(false);

  // Only a height the user dragged is saved. The browser's resize handle writes
  // it to the inline style, which nothing else does, while offsetHeight also
  // changes whenever the content grows or the panel is first laid out.
  useEffect(() => {
    if (!containerRef.current || !onResizeEnd || isCollapsed || isFullscreen) return;

    const savedHeight = typeof height === "number" ? `${height}px` : height;
    let timeoutId: NodeJS.Timeout;
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.target === containerRef.current) {
          clearTimeout(timeoutId);
          timeoutId = setTimeout(() => {
            const el = entry.target as HTMLElement;
            const newHeight = `${el.offsetHeight}px`;
            const isDragged = el.style.height !== "" && el.style.height !== savedHeight;
            // Ignore 0px readings from a module that is not laid out yet
            if (isDragged && newHeight !== savedHeight && el.offsetHeight > 0) {
              onResizeEnd(id, `${el.offsetWidth}px`, newHeight);
            }
          }, 500);
        }
      }
    });

    resizeObserver.observe(containerRef.current);
    return () => {
      resizeObserver.disconnect();
      clearTimeout(timeoutId);
    };
  }, [id, isCollapsed, isFullscreen, onResizeEnd, height]);

  const currentHeight = (!isCollapsed && !isFullscreen && height) ? height : undefined;
  const basis = SPAN_BASIS[span] ?? SPAN_BASIS.full;

  // Width is a share of the row. min-width 0 lets the content shrink to it
  // instead of pushing the module onto a row of its own.
  const spanStyle: React.CSSProperties = {
    flex: `0 0 ${basis}`,
    width: basis,
    minWidth: 0,
    maxWidth: "100%",
    boxSizing: "border-box",
  };

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 100 : 1,
    opacity: isDragging ? 0.8 : 1,
    position: "relative",
    display: "flex",
    flexDirection: "column",
    backgroundColor: "var(--color-surface)",
    border: "1px solid var(--color-border)",
    borderRadius: "var(--border-radius)",
    resize: (!isCollapsed && !isDragging) ? "vertical" : "none",
    minHeight: "auto",
    height: currentHeight,
    overflow: "hidden",
    ...spanStyle,
  };

  const badgeContainerStyle: React.CSSProperties = {
    position: "absolute",
    top: "4px",
    right: "4px",
    display: "flex",
    gap: "8px",
    zIndex: 10,
    backgroundColor: "transparent",
    padding: "2px",
  };

  const dragBadgeStyle: React.CSSProperties = {
    position: "absolute",
    top: "4px",
    left: "4px",
    zIndex: 10,
    backgroundColor: "transparent",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    color: "var(--color-placeholder)",
    cursor: "grab",
    userSelect: "none",
    padding: "2px 4px",
  };

  const collapsedBarStyle: React.CSSProperties = {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "transparent",
    padding: "4px 10px",
    cursor: "grab",
    userSelect: "none",
  };

  const spanControl = onSpanChange && (
    <SpanControl span={span} onChange={(next) => onSpanChange(id, next)} />
  );

  if (isFullscreen) {
    return (
      <>
        <div ref={setNodeRef} style={{ ...style, opacity: 0.3, pointerEvents: "none" }} />
        {createPortal(
          <div className="modal-overlay" style={{ zIndex: 2000 }}>
            <div className="modal-content" style={{ width: "95vw", height: "95vh", maxWidth: "1400px", padding: "0", display: "flex", flexDirection: "column" }}>
              <div style={collapsedBarStyle}>
                <div><span style={{ fontSize: "0.85em", fontWeight: "bold", color: "var(--color-placeholder)" }}>{title || id.toUpperCase()} (FULLSCREEN)</span></div>
                <button className="button-svg" title="Close Fullscreen" onClick={(e) => { e.stopPropagation(); setIsFullscreen(false); }}>
                  <span style={{ fontSize: "1.2em", fontWeight: "bold" }}>&#x2715;</span>
                </button>
              </div>
              <div style={{ flexGrow: 1, overflow: "auto" }}>
                <div style={{ padding: "10px", height: "100%", boxSizing: "border-box" }}>
                   {children}
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
      </>
    );
  }

  if (isCollapsed) {
    const collapsedContainerStyle: React.CSSProperties = {
      transform: CSS.Transform.toString(transform),
      transition,
      zIndex: isDragging ? 100 : 1,
      opacity: isDragging ? 0.8 : 1,
      backgroundColor: "var(--color-surface)",
      border: "1px solid var(--color-border)",
      borderRadius: "var(--border-radius)",
      ...spanStyle, // Keeps its share of the row while collapsed
    };

    return (
      <div ref={setNodeRef} style={collapsedContainerStyle} className="module-wrapper-container">
        <div style={collapsedBarStyle} {...attributes} {...listeners}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
            <span style={{ color: "var(--color-placeholder)", letterSpacing: "2px", fontWeight: "bold" }}>&#x22EE;&#x22EE;</span>
            <span style={{ fontWeight: "bold", color: "var(--color-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{title || id.toUpperCase()}</span>
          </div>
          <div style={{ display: "flex", gap: "8px" }}>
            {spanControl}
            <button className="button-svg" title="Expand" onClick={(e) => { e.stopPropagation(); onToggleCollapse(id, false); }} onPointerDown={(e) => e.stopPropagation()}>
              <span style={{ fontSize: "1.2em", fontWeight: "bold" }}>+</span>
            </button>
            {onRemove && (
              <button className="button-svg" title="Remove" onClick={(e) => { e.stopPropagation(); onRemove(id); }} onPointerDown={(e) => e.stopPropagation()}>
                <span style={{ color: "var(--color-error, #f44336)", fontWeight: "bold" }}>&#x2715;</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div ref={setNodeRef} style={style} className="module-wrapper-container expanded">
      <div style={dragBadgeStyle} {...attributes} {...listeners} className="drag-badge">
        <span style={{ letterSpacing: "1px", fontWeight: "bold" }}>&#x22EE;&#x22EE;</span>
      </div>
      <div style={badgeContainerStyle} className="controls-badge">
        {spanControl}
        <button className="button-svg" title="Fullscreen" onClick={(e) => { e.stopPropagation(); setIsFullscreen(true); }} onPointerDown={(e) => e.stopPropagation()}>
          <span style={{ fontSize: "1.0em" }}>&#x26F6;</span>
        </button>
        <button className="button-svg" title="Collapse" onClick={(e) => { e.stopPropagation(); onToggleCollapse(id, true); }} onPointerDown={(e) => e.stopPropagation()}>
          <span style={{ fontSize: "1.2em", fontWeight: "bold" }}>-</span>
        </button>
        {onRemove && (
          <button className="button-svg" title="Remove" onClick={(e) => { e.stopPropagation(); onRemove(id); }} onPointerDown={(e) => e.stopPropagation()}>
            <span style={{ color: "var(--color-error, #f44336)", fontWeight: "bold" }}>&#x2715;</span>
          </button>
        )}
      </div>
      <div style={{ flexGrow: 1, overflow: "auto", display: "flex", flexDirection: "column", minWidth: 0 }}>
        {children}
      </div>
    </div>
  );
}
