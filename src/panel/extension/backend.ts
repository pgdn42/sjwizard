import { createExtensionBackend } from "./extensionBackend";
import { firestoreAccount } from "./firestoreAccount";

/** The panel's and the history page's storage. One per page, from its start to its end. */
export const extensionBackend = createExtensionBackend(firestoreAccount);
