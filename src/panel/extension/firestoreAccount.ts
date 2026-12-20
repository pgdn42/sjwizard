// The account's side of the sync, in Firestore.

import { onAuthStateChanged, signOut } from "firebase/auth";
import { auth } from "../../services/firebase";
import {
  changeUserSettings,
  deleteDocument,
  onServerCollection,
  onServerUserSettings,
  setDocument,
} from "../../services/firestoreService";
import type { ListModuleId } from "../fields";
import { readTemplate, type Plain } from "../stored";
import type { Account } from "./accountSync";
import { landing, type Change, type TemplateSet } from "./outbox";

const COLLECTIONS: Record<ListModuleId, string> = { chat: "chatTemplates", templates: "templates" };

// The times are the change's own and not those of the sending, so that sending
// it twice writes the same thing twice.
function docOf({ list, fields, isNew, at }: TemplateSet & { at: string }): Plain {
  return {
    ...fields,
    // Installs from before the two languages read only `label` and `content`.
    ...(list === "templates" && { label: fields.labelSE, content: fields.contentSE, updatedAt: at }),
    ...(isNew && { createdAt: at }),
  };
}

function write(uid: string, change: Change): Promise<void> {
  if (change.type === "settings") return changeUserSettings(uid, (stored) => landing(change, stored));
  const collection = COLLECTIONS[change.list];
  return change.type === "set"
    ? setDocument(collection, change.templateId, docOf(change))
    : deleteDocument(collection, change.templateId);
}

export const firestoreAccount: Account = {
  watchUser: (onUser) =>
    onAuthStateChanged(auth, (user) => onUser(user ? { uid: user.uid, email: user.email } : null)),
  signOut: () => signOut(auth),

  watchSettings: (uid, onSettings, onError) => onServerUserSettings(uid, onSettings, onError),
  watchTemplates: (list, uid, onTemplates, onError) =>
    onServerCollection(
      COLLECTIONS[list],
      uid,
      (docs) => onTemplates(docs.map((d) => readTemplate(String(d.id), d))),
      onError
    ),

  async send(uid, change) {
    // Between a change of user and our hearing of it, one account's templates
    // would be written as the other's.
    if (auth.currentUser?.uid !== uid) throw new Error("Not signed in to that account.");
    await write(uid, change);
  },
};
