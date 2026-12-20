import { useId, useRef, type FocusEventHandler, type KeyboardEvent, type Ref } from "react";
import { cx } from "./dom";
import { tokenize } from "./engine";
import type { Field } from "./fields";
import { FieldMenu, type MenuRow } from "./FieldMenu";
import { rowId } from "./follow";

export interface OpenMenu {
  rows: MenuRow[];
  typed: string;
  /** Where in the text the @ is. */
  at: number;
  chosen: number;
  onChoose(index: number): void;
  onPick(field: Field): void;
}

interface FieldTextProps {
  ref: Ref<HTMLTextAreaElement>;
  id: string;
  label: string;
  placeholder: string;
  value: string;
  readOnly: boolean;
  /** Fields that are clicked go here, even while the focus is elsewhere. */
  isTarget: boolean;
  /** Where a field just arrived that the guide wants seen. */
  arrived: number | null;
  menu: OpenMenu | null;
  /** `caret` is null while a stretch of text is selected. */
  onChange(value: string, caret: number | null): void;
  onCaret(caret: number | null): void;
  onFocus: FocusEventHandler<HTMLTextAreaElement>;
  onBlur(): void;
  onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void;
}

const caretOf = ({ selectionStart, selectionEnd }: HTMLTextAreaElement) =>
  selectionStart === selectionEnd ? selectionStart : null;

/** The text node and the place in it that `offset` characters into an element come to. */
function pointAt(element: Element, offset: number): [Node, number] {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let left = offset;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const { length } = node.textContent!;
    if (left <= length) return [node, left];
    left -= length;
  }
  return [element, element.childNodes.length];
}

/**
 * A text area that shows its fields. A textarea cannot style parts of its text,
 * so the same text lies behind it, invisible but for the fields' backgrounds.
 * It also gives the textarea its height, which is why neither ever scrolls, and
 * it knows where on screen a character is, which a textarea does not tell.
 */
export function FieldText(props: FieldTextProps) {
  const { ref, id, label, value, readOnly, isTarget, arrived, menu } = props;
  const menuId = useId();
  const mirror = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement | null>(null);

  /** From the left edge of the @ to the bottom of the line the caret is on. */
  const whereTyped = (at: number, length: number) => () => {
    const range = document.createRange();
    // Past the @ and back over it, so as not to end up last on the line before.
    const [node, pastAt] = pointAt(mirror.current!, at + 1);
    range.setStart(node, Math.max(0, pastAt - 1));
    range.setEnd(...pointAt(mirror.current!, at + length));
    const boxes = [...(range.getClientRects?.() ?? [])];
    if (boxes.length === 0) return input.current!.getBoundingClientRect();
    const [first, last] = [boxes[0], boxes[boxes.length - 1]];
    return new DOMRect(first.left, last.top, 0, last.height);
  };

  const segments = tokenize(value);
  const name = segments.findIndex((s) => s.field?.name === "Namn");
  let at = 0;
  return (
    <div className={cx("e-text", isTarget && "is-target")}>
      <div ref={mirror} className="e-layer e-mirror" aria-hidden="true">
        {segments.map(({ text, field }, i) => {
          const start = at;
          at += text.length;
          if (!field) return text;
          return (
            <span
              key={i}
              className={cx("e-mark", field.scope === "sub" && "e-mark-sub", start === arrived && "is-new")}
              data-guide={i === name ? "name" : undefined}
            >
              {text}
            </span>
          );
        })}
        {/* Without it a trailing line break would take no height. */}
        {"\u200b"}
      </div>
      <textarea
        ref={(el) => {
          input.current = el;
          if (typeof ref === "function") ref(el);
          else if (ref) ref.current = el;
        }}
        id={id}
        className="e-layer e-input"
        aria-label={label}
        aria-autocomplete="list"
        aria-haspopup="listbox"
        aria-controls={menu ? menuId : undefined}
        aria-activedescendant={menu ? rowId(menuId, menu.chosen) : undefined}
        placeholder={props.placeholder}
        value={value}
        readOnly={readOnly}
        rows={1}
        spellCheck={false}
        onChange={(e) => props.onChange(e.target.value, caretOf(e.target))}
        onSelect={(e) => props.onCaret(caretOf(e.currentTarget))}
        onFocus={props.onFocus}
        onBlur={props.onBlur}
        onKeyDown={props.onKeyDown}
      />
      {menu && input.current && (
        <FieldMenu
          id={menuId}
          rows={menu.rows}
          typed={menu.typed}
          chosen={menu.chosen}
          near={input.current}
          where={whereTyped(menu.at, menu.typed.length + 1)}
          onChoose={menu.onChoose}
          onPick={menu.onPick}
        />
      )}
    </div>
  );
}
