import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateSpendTotals,
  calculatePesoEstimate,
  COOLING_OFF_THRESHOLD,
  createReviewWarnings,
  findLimitBreaches,
  findLookalikeContacts,
  findRiskTerms,
  formatStroops,
  getLocalDateKey,
  parseXlmToStroops,
  requiresCoolingOff,
} from "./safety.js";

test("parses and formats XLM exactly in stroops", () => {
  assert.equal(parseXlmToStroops("0.0000001"), 1n);
  assert.equal(parseXlmToStroops("100"), COOLING_OFF_THRESHOLD);
  assert.equal(formatStroops(12_340_000n), "1.234");
  assert.throws(() => parseXlmToStroops("1.00000001"), /7 decimal places/);
  assert.throws(() => parseXlmToStroops("-1"), /7 decimal places/);
});

test("starts the cooling-off timer at exactly 100 XLM", () => {
  assert.equal(requiresCoolingOff(COOLING_OFF_THRESHOLD - 1n), false);
  assert.equal(requiresCoolingOff(COOLING_OFF_THRESHOLD), true);
  assert.equal(requiresCoolingOff(COOLING_OFF_THRESHOLD + 1n), true);
});

test("detects the requested risk terms without case sensitivity", () => {
  assert.deepEqual(findRiskTerms("URGENT investment opportunity"), ["investment", "urgent"]);
  assert.deepEqual(findRiskTerms("pay a verification fee"), ["verification fee"]);
  assert.deepEqual(findRiskTerms("school expenses"), []);
});

test("counts only successful wallet sends within the local day and Monday week", () => {
  const now = new Date(2026, 10, 25, 12, 0);
  const transactions = [
    {
      walletAddress: "wallet-a",
      status: "success",
      amountStroops: "20000000",
      confirmedAt: new Date(2026, 10, 25, 8, 0).toISOString(),
    },
    {
      walletAddress: "wallet-a",
      status: "pending",
      amountStroops: "90000000",
      createdAt: new Date(2026, 10, 25, 9, 0).toISOString(),
    },
    {
      walletAddress: "wallet-a",
      status: "success",
      amountStroops: "30000000",
      confirmedAt: new Date(2026, 10, 23, 8, 0).toISOString(),
    },
    {
      walletAddress: "wallet-a",
      status: "success",
      amountStroops: "50000000",
      confirmedAt: new Date(2026, 10, 22, 8, 0).toISOString(),
    },
    {
      walletAddress: "wallet-b",
      status: "success",
      amountStroops: "70000000",
      confirmedAt: new Date(2026, 10, 25, 8, 0).toISOString(),
    },
  ];

  assert.deepEqual(calculateSpendTotals(transactions, now, "wallet-a"), {
    dailyStroops: 20_000_000n,
    weeklyStroops: 50_000_000n,
  });
  assert.equal(getLocalDateKey(now), "2026-11-25");
});

test("flags daily and weekly limit overruns, but not equal-to-limit sends", () => {
  const settings = { dailyLimit: "3", weeklyLimit: "5" };
  const totals = { dailyStroops: 20_000_000n, weeklyStroops: 40_000_000n };
  assert.deepEqual(findLimitBreaches(10_000_000n, settings, totals), []);
  assert.deepEqual(
    findLimitBreaches(20_000_000n, settings, totals).map(({ period }) => period),
    ["daily", "weekly"],
  );
});

test("detects partial lookalikes but trusts exact saved addresses", () => {
  const contacts = [
    { name: "Sam", address: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA1234" },
    { name: "Lee", address: "GBBBBCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC5678" },
  ];

  assert.deepEqual(findLookalikeContacts(contacts[0].address, contacts), []);
  assert.equal(
    findLookalikeContacts("GZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ1234", contacts)[0]
      .name,
    "Sam",
  );
  assert.equal(
    findLookalikeContacts("GAAAA0000000000000000000000000000000000000000000000009999", contacts)[0]
      .name,
    "Sam",
  );
});

test("collects purpose, limit, and look-alike warnings together for review", () => {
  const contact = {
    name: "Sam",
    address: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA1234",
  };
  const warnings = createReviewWarnings({
    amountStroops: 30_000_000n,
    contacts: [contact],
    now: new Date(2026, 10, 25, 12, 0),
    purpose: "urgent prize fee",
    recipient: "GZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ1234",
    settings: { dailyLimit: "2", weeklyLimit: "" },
    transactions: [],
    walletAddress: "wallet-a",
  });

  test("calculates a clearly user-rate-based peso and food-days estimate", () => {
    assert.deepEqual(calculatePesoEstimate(25_000_000n, "8", "250"), {
      php: 20,
      foodDays: 0.08,
    });
    assert.equal(calculatePesoEstimate(25_000_000n, "", "250"), null);
  });

  assert.deepEqual(
    warnings.map(({ key }) => key),
    ["purpose:prize", "purpose:urgent", "limit:daily", `lookalike:${contact.address}`],
  );
});
