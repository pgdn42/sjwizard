import { beforeEach, describe, expect, it, vi } from "vitest";

// The two collection readers, with Firestore replaced by a snapshot that is
// handed straight to their listener. What is pinned is how a doc becomes an
// object: the doc id always wins over a stored `id` field.

interface FakeDoc {
  id: string;
  data: () => Record<string, unknown>;
}

let docs: FakeDoc[] = [];

vi.mock("./firebase", () => ({ db: {} }));
vi.mock("firebase/firestore", () => ({
  collection: vi.fn(() => ({})),
  query: vi.fn(() => ({})),
  where: vi.fn(() => ({})),
  or: vi.fn(() => ({})),
  onSnapshot: vi.fn(
    (_q: unknown, listener: (snapshot: { forEach: (fn: (d: FakeDoc) => void) => void }) => void) => {
      listener({ forEach: (fn) => docs.forEach(fn) });
      return () => {};
    }
  ),
  addDoc: vi.fn(),
  updateDoc: vi.fn(),
  deleteDoc: vi.fn(),
  doc: vi.fn(),
  getDoc: vi.fn(),
  setDoc: vi.fn(),
}));

import { onCollectionUpdate, onUserCollectionUpdate } from "./firestoreService";

beforeEach(() => {
  // A doc an older edit wrote its own id into - and then, say, copied or
  // re-imported under a new one.
  docs = [
    { id: "real-id", data: () => ({ id: "stale-id", labelSE: "Hej" }) },
    { id: "clean-id", data: () => ({ labelSE: "Tack" }) },
  ];
});

describe("firestoreService readers", () => {
  it("onCollectionUpdate keys every doc by its Firestore id, not a stored field", () => {
    const callback = vi.fn();
    onCollectionUpdate("chatTemplates", "u1", callback);

    expect(callback).toHaveBeenCalledWith([
      { id: "real-id", labelSE: "Hej" },
      { id: "clean-id", labelSE: "Tack" },
    ]);
  });

  it("onUserCollectionUpdate does the same", () => {
    const callback = vi.fn();
    onUserCollectionUpdate("chatTemplates", "u1", callback);

    const [data] = callback.mock.calls[0] as [{ id: string }[]];
    expect(data.map((d) => d.id)).toEqual(["real-id", "clean-id"]);
  });
});
