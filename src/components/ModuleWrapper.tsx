import React, { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

interface ModuleWrapperProps {
  id: string;
  title?: string;
  children: React.ReactNode;
  isCollapsed?: boolean;
  onToggleCollapse: (id: string, collapsed: boolean) => void;
  width?: string | number;
  height?: string | number;
  onResizeEnd?: (id: string, width: string, height: string) => void;
  onRemove?: (id: string) => void;
}

export function ModuleWrapper({
  id,
  title,
  children,
  isCollapsed = false,
  onToggleCollapse,
  width,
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

  useEffect(() => {
    if (!containerRef.current || !onResizeEnd || isCollapsed || isFullscreen) return;

    let timeoutId: NodeJS.Timeout;
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.target === containerRef.current) {
          clearTimeout(timeoutId);
          timeoutId = setTimeout(() => {
            const newWidth = `${(entry.target as HTMLElement).offsetWidth}px`;
            const newHeight = `${(entry.target as HTMLElement).offsetHeight}px`;
            
            // Only fire if it differs significantly
            if (newWidth !== width || newHeight !== height) {
                // Ignore very small 0px or weird auto values on init
                if ((entry.target as HTMLElement).offsetWidth > 0) {
                    onResizeEnd(id, newWidth, newHeight);
                }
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
  }, [id, isCollapsed, isFullscreen, onResizeEnd, width, height]);

  const currentWidth = (!isCollapsed && !isFullscreen && width) ? width : undefined;
  const currentHeight = (!isCollapsed && !isFullscreen && height) ? height : undefined;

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
    resize: (!isCollapsed && !isDragging) ? "both" : "none",
    minWidth: "auto",
    minHeight: "auto",
    width: currentWidth,
    height: currentHeight,
    maxWidth: "100%",
    overflow: "hidden", 
    flex: currentWidth ? "0 0 auto" : "1 1 auto", 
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
      width: currentWidth || "100%", // Maintain width if set, otherwise fill
      flex: "0 0 auto", // Prevent from growing vertically
    };

    return (
      <div ref={setNodeRef} style={collapsedContainerStyle} className="module-wrapper-container">
        <div style={collapsedBarStyle} {...attributes} {...listeners}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <span style={{ color: "var(--color-placeholder)", letterSpacing: "2px", fontWeight: "bold" }}>&#x22EE;&#x22EE;</span>
            <span style={{ fontWeight: "bold", color: "var(--color-primary)" }}>{title || id.toUpperCase()}</span>
          </div>
          <div style={{ display: "flex", gap: "8px" }}>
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
      <div style={{ flexGrow: 1, overflow: "auto", display: "flex", flexDirection: "column" }}>
        {children}
      </div>
    </div>
  );
}
