import React, { useRef } from "react";
import { createRoot } from "react-dom/client";
import { describe, it, expect, vi } from "vitest";

// React 19 warns when updates happen outside act(). This test deliberately lets
// a real render loop run so the regression shows up as runaway subscriptions.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = false;

const counters = vi.hoisted(() => ({ subscriptions: 0, renders: 0, snapshots: 0 }));

vi.mock("../src/firebase", () => ({
  auth: { currentUser: { uid: "u1" } },
  handleFirestoreError: vi.fn(),
  OperationType: { GET: "GET", WRITE: "WRITE" },
}));

vi.mock("../src/lib/safeSnapshot", () => ({
  safeOnSnapshot: (_query: any, onNext: (snap: any) => void) => {
    counters.subscriptions += 1;
    const subscription = counters.subscriptions;
    // Stop feeding snapshots after the cap so a broken implementation
    // fails quickly instead of hanging the test run.
    if (subscription < 60) {
      setTimeout(() => {
        counters.snapshots += 1;
        onNext({ docs: [], docChanges: () => [] });
      }, 0);
    }
    return () => {};
  },
}));

vi.mock("../src/lib/stationRepo", () => ({
  typingCollection: () => ({}),
  latestMessagesQuery: () => ({}),
  addRoomMessage: vi.fn(),
}));

vi.mock("../src/lib/cosmicUI", () => ({ showToast: vi.fn() }));

import { useSessionChat } from "../src/lib/useSessionChat";

const user = { uid: "u1", displayName: "Tester" } as any;

function Harness() {
  counters.renders += 1;
  const userRef = useRef(user);
  const roomSnapshotRef = useRef(null);
  const isExitingRef = useRef(false);
  // The session engine passes a fresh wrapper object on every render. The hook
  // must not re-subscribe just because that wrapper's identity changed.
  useSessionChat("room1", user, false, { userRef, roomSnapshotRef, isExitingRef });
  return null;
}

describe("useSessionChat subscription stability", () => {
  it("keeps its listeners when the shared wrapper object is recreated", async () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    root.render(<Harness />);
    await new Promise((resolve) => setTimeout(resolve, 1500));

    expect(counters.subscriptions).toBeLessThan(6);
    expect(counters.renders).toBeLessThan(6);

    root.unmount();
  });
});
