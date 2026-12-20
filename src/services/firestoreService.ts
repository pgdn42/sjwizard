// src/services/firestoreService.ts

import {
  collection,
  query,
  where,
  or,
  onSnapshot,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  setDoc,
  runTransaction,
  type Query,
  type DocumentData,
} from "firebase/firestore";
import { db } from "./firebase";

/**
 * Attaches a real-time listener to a Firestore collection, with optional
 * filtering for public and user-owned documents.
 *
 * @param collectionName - The name of the collection to listen to.
 * @param userId - The ID of the authenticated user. If null, only public documents are fetched.
 * @param callback - The function to call with the updated data.
 * @returns An unsubscribe function to detach the listener.
 */
export function onCollectionUpdate(
  collectionName: string,
  userId: string | null,
  callback: (data: DocumentData[]) => void
) {
  const dataCollection = collection(db, collectionName);
  let q: Query;

  if (userId) {
    q = query(
      dataCollection,
      or(where("visibility", "==", "public"), where("ownerId", "==", userId))
    );
  } else {
    q = query(dataCollection, where("visibility", "==", "public"));
  }

  const unsubscribe = onSnapshot(q, (querySnapshot) => {
    const data: DocumentData[] = [];
    querySnapshot.forEach((doc) => {
      // The doc id goes last, so it wins: an edit could once write the id back
      // into the doc as a field, and a stored `id` must never outrank the key
      // the doc actually lives under - every update and delete is sent there.
      data.push({ ...doc.data(), id: doc.id });
    });
    callback(data);
  });

  return unsubscribe;
}

export function onUserCollectionUpdate(
  collectionName: string,
  userId: string,
  callback: (data: DocumentData[]) => void
) {
  const dataCollection = collection(db, collectionName);
  const q = query(dataCollection, where("ownerId", "==", userId));

  const unsubscribe = onSnapshot(q, (querySnapshot) => {
    const data: DocumentData[] = [];
    querySnapshot.forEach((doc) => {
      // The doc id wins over any stored `id` field, as above.
      data.push({ ...doc.data(), id: doc.id });
    });
    callback(data);
  });

  return unsubscribe;
}
/**
 * Adds a new document to a specified collection.
 *
 * @param collectionName - The name of the collection.
 * @param data - The data object for the new document.
 * @returns The ID of the newly created document.
 */
export async function addDocument(
  collectionName: string,
  data: DocumentData
): Promise<string> {
  const collectionRef = collection(db, collectionName);
  const docRef = await addDoc(collectionRef, data);
  return docRef.id;
}

/**
 * Updates an existing document in a specified collection.
 *
 * @param collectionName - The name of the collection.
 * @param docId - The ID of the document to update.
 * @param data - An object containing the fields to update.
 */
export async function updateDocument(
  collectionName: string,
  docId: string,
  data: DocumentData
): Promise<void> {
  const docRef = doc(db, collectionName, docId);
  await updateDoc(docRef, data);
}

/**
 * Deletes a document from a specified collection.
 *
 * @param collectionName - The name of the collection.
 * @param docId - The ID of the document to delete.
 */
export async function deleteDocument(
  collectionName: string,
  docId: string
): Promise<void> {
  const docRef = doc(db, collectionName, docId);
  await deleteDoc(docRef);
}
//USER SETTINGS//
/**
 * Listens to a user's settings document.
 *
 * `onData(null)` means the server itself says there is no document, so it is
 * safe to create one. Offline with nothing cached, Firestore also reports a
 * missing document, only marked `fromCache`; that is not an answer and goes to
 * `onError`. The listener stays attached and delivers the document once the
 * server is reached.
 *
 * @returns An unsubscribe function to detach the listener.
 */
export function onUserSettingsUpdate(
  userId: string,
  onData: (data: DocumentData | null) => void,
  onError: (error: Error) => void
): () => void {
  return onSnapshot(
    doc(db, "userSettings", userId),
    (snapshot) => {
      if (snapshot.exists()) onData(snapshot.data());
      else if (snapshot.metadata.fromCache) onError(new Error("The settings could not be reached."));
      else onData(null);
    },
    onError
  );
}

/**
 * Creates the initial settings document for a new user.
 *
 * @param userId - The ID of the new user.
 * @param defaultSettings - The default settings object to save.
 */
export async function createUserSettings(
  userId: string,
  defaultSettings: DocumentData
): Promise<void> {
  const docRef = doc(db, "userSettings", userId);
  await setDoc(docRef, defaultSettings);
}

/**
 * Updates an existing user settings document in Firestore using a merge.
 * This only modifies the fields provided and leaves other fields untouched.
 *
 * @param userId - The ID of the user.
 * @param newSettings - An object containing the fields to update.
 */
export async function updateUserSettings(
  userId: string,
  newSettings: DocumentData
): Promise<void> {
  const docRef = doc(db, "userSettings", userId);
  // Using { merge: true } ensures we don't overwrite the entire document
  await setDoc(docRef, newSettings, { merge: true });
}

//SYNC: the account as the server has it//
//
// The extension shows its own copy and replaces that with what arrives here, so
// nothing but the server's own word may get through. Firestore also reports an
// empty list or a missing document when it is merely offline (`fromCache`), and
// it reports our writes before the server has them (`hasPendingWrites`). Both
// listeners ask for metadata changes: otherwise a list that was empty offline
// and is empty on the server too would never be reported at all.

/**
 * The user's settings document, or null when the server says there is none.
 * `onError` is also called while the server cannot be reached and nothing is
 * known; the listener stays attached and answers once it can be.
 */
export function onServerUserSettings(
  userId: string,
  onData: (data: DocumentData | null) => void,
  onError: (error: Error) => void
): () => void {
  return onSnapshot(
    doc(db, "userSettings", userId),
    { includeMetadataChanges: true },
    (snapshot) => {
      const { fromCache, hasPendingWrites } = snapshot.metadata;
      if (fromCache && !snapshot.exists()) onError(new Error("The settings could not be reached."));
      if (fromCache || hasPendingWrites) return;
      onData(snapshot.exists() ? snapshot.data() : null);
    },
    onError
  );
}

/** The documents the user may see: the public ones and their own. */
export function onServerCollection(
  collectionName: string,
  userId: string,
  onData: (data: DocumentData[]) => void,
  onError: (error: Error) => void
): () => void {
  return onSnapshot(
    query(
      collection(db, collectionName),
      or(where("visibility", "==", "public"), where("ownerId", "==", userId))
    ),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
      // The doc id wins over any stored `id` field, as above.
      onData(snapshot.docs.map((d) => ({ ...d.data(), id: d.id })));
    },
    onError
  );
}

/**
 * Changes the settings document on the basis of what it holds at that moment.
 * `decide` gets null when there is none, and returns what to merge into it or
 * null to leave it alone. If somebody else saves in between, it is asked again.
 * Needs the server, so offline this is refused rather than queued.
 */
export async function changeUserSettings(
  userId: string,
  decide: (stored: DocumentData | null) => DocumentData | null
): Promise<void> {
  const docRef = doc(db, "userSettings", userId);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(docRef);
    const changes = decide(snapshot.exists() ? snapshot.data() : null);
    if (changes) transaction.set(docRef, changes, { merge: true });
  });
}

/**
 * Writes a document under an id made by us, whether or not it is there. Only
 * the fields given are changed, and doing it twice is the same as doing it once.
 */
export async function setDocument(
  collectionName: string,
  docId: string,
  data: DocumentData
): Promise<void> {
  await setDoc(doc(db, collectionName, docId), data, { merge: true });
}
