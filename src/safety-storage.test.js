import assert from "node:assert/strict";
import test from "node:test";
import {
  createEmptyWalletData,
  loadWalletData,
  saveWalletData,
} from "./safety-storage.js";

test("persists settings, contacts, and notes independently for each wallet", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const values = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
    },
  });

  try {
    const first = createEmptyWalletData();
    first.settings.dailyLimit = "25";
    first.contacts.push({ name: "Sam", address: "G-address-a" });
    first.transactions.push({
      walletAddress: "wallet-a",
      to: "G-address-b",
      amountStroops: "10000000",
      purpose: "allowance",
      note: "tuition",
      hash: "a".repeat(64),
      status: "success",
      createdAt: "2026-11-25T10:00:00.000Z",
      confirmedAt: "2026-11-25T10:00:00.000Z",
    });

    saveWalletData("wallet-a", first);
    const loaded = loadWalletData("wallet-a");

    assert.equal(loaded.settings.dailyLimit, "25");
    assert.equal(loaded.contacts[0].name, "Sam");
    assert.equal(loaded.transactions[0].note, "tuition");
    assert.deepEqual(loadWalletData("wallet-b"), createEmptyWalletData());
  } finally {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
  }
});

test("surfaces corrupted wallet data rather than silently resetting limits", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: () => "{broken",
      setItem: () => {},
    },
  });

  try {
    assert.throws(() => loadWalletData("wallet-a"), /Could not read saved wallet data/);
  } finally {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
  }
});
