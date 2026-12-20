// Both template lists, and the copy of the chat templates that the autocomplete reads.

import { useEffect, useMemo, useRef, useState } from "react";
import { sortChatTemplates } from "../utils/chatTemplateSort";
import { fill, type FillContext } from "./engine";
import { LIST_MODULES, type ListModuleId } from "./fields";
import type { Backend, PanelTemplate, Platform } from "./ports";

/** Null until that list has been read. */
export type Templates = Record<ListModuleId, PanelTemplate[] | null>;

const UNREAD: Templates = { chat: null, templates: null };
const NO_ORDER: string[] = [];

export function useTemplates(uid: string | null, backend: Backend, chatOrder: string[] = NO_ORDER): Templates {
  // Tagged with their owner, so one account's templates never show as another's.
  const [read, setRead] = useState<{ uid: string | null; lists: Templates }>({ uid: null, lists: UNREAD });

  useEffect(() => {
    if (!uid) return;
    const stops = LIST_MODULES.map((kind) =>
      backend.watchTemplates(kind, uid, (templates) =>
        setRead((prev) => ({
          uid,
          lists: { ...(prev.uid === uid ? prev.lists : UNREAD), [kind]: templates },
        }))
      )
    );
    return () => {
      stops.forEach((stop) => stop());
      setRead({ uid: null, lists: UNREAD });
    };
  }, [uid, backend]);

  const { chat, templates } = uid !== null && read.uid === uid ? read.lists : UNREAD;
  return useMemo(() => {
    const sorted = (list: PanelTemplate[] | null, order: string[]) =>
      list && (sortChatTemplates(list, order) as PanelTemplate[]);
    return { chat: sorted(chat, chatOrder), templates: sorted(templates, NO_ORDER) };
  }, [chat, templates, chatOrder]);
}

/** Long enough that typing in a form does not send the whole list per letter. */
export const MIRROR_DELAY_MS = 400;

/**
 * Sends the chat templates to the autocomplete as they would be inserted now. A
 * language with an empty field is sent without text, so that it is not offered.
 *
 * `chat` is null until the list and the settings have been read, and nothing is
 * sent before that: the empty list would wipe a working one whenever the storage
 * is slow or unreachable, and without the name every greeting would be left out.
 */
export function useChatMirror(platform: Platform, chat: PanelTemplate[] | null, ctx: FillContext) {
  const sent = useRef("");

  useEffect(() => {
    if (!platform.mirrorChatTemplates || !chat) return;
    const timer = setTimeout(() => {
      const filled = (text: string | undefined) => {
        const result = fill(text ?? "", ctx);
        return result.gaps.length > 0 ? "" : result.text;
      };
      const ready = chat.map((t) => ({ ...t, contentSE: filled(t.contentSE), contentEN: filled(t.contentEN) }));
      const snapshot = JSON.stringify(ready);
      if (snapshot === sent.current) return;
      sent.current = snapshot;
      platform.mirrorChatTemplates?.(ready);
    }, MIRROR_DELAY_MS);
    return () => clearTimeout(timer);
  }, [platform, chat, ctx]);
}
