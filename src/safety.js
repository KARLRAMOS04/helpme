export const STROOPS_PER_XLM = 10_000_000n;
export const COOLING_OFF_THRESHOLD = 100n * STROOPS_PER_XLM;

const RISK_TERMS = ["investment", "double", "prize", "urgent", "verification fee"];

export function requiresCoolingOff(amountStroops) {
  return BigInt(amountStroops) >= COOLING_OFF_THRESHOLD;
}

export function parseXlmToStroops(value) {
  const normalized = String(value).trim();
  const match = /^(0|[1-9]\d*)(?:\.(\d{1,7}))?$/.exec(normalized);

  if (!match) {
    throw new Error("Enter an XLM amount with no more than 7 decimal places.");
  }

  const whole = BigInt(match[1]);
  const fractional = BigInt((match[2] ?? "").padEnd(7, "0") || "0");
  return whole * STROOPS_PER_XLM + fractional;
}

export function formatStroops(amount) {
  const value = typeof amount === "bigint" ? amount : BigInt(amount);
  const whole = value / STROOPS_PER_XLM;
  const fractional = (value % STROOPS_PER_XLM)
    .toString()
    .padStart(7, "0")
    .replace(/0+$/, "");
  return fractional ? `${whole}.${fractional}` : whole.toString();
}

export function findRiskTerms(purpose) {
  const normalized = purpose.toLocaleLowerCase();
  return RISK_TERMS.filter((term) => normalized.includes(term));
}

function localDayStart(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function localWeekStart(date) {
  const start = localDayStart(date);
  const daysSinceMonday = (start.getDay() + 6) % 7;
  start.setDate(start.getDate() - daysSinceMonday);
  return start;
}

export function calculateSpendTotals(transactions, now = new Date(), walletAddress) {
  const today = localDayStart(now).getTime();
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  const week = localWeekStart(now).getTime();
  let dailyStroops = 0n;
  let weeklyStroops = 0n;

  for (const transaction of transactions) {
    if (transaction.status !== "success") continue;
    if (walletAddress && transaction.walletAddress !== walletAddress) continue;

    const timestamp = new Date(transaction.confirmedAt ?? transaction.createdAt).getTime();
    if (!Number.isFinite(timestamp) || timestamp > now.getTime()) continue;

    const amount = BigInt(transaction.amountStroops);
    if (timestamp >= today && timestamp < tomorrow) dailyStroops += amount;
    if (timestamp >= week) weeklyStroops += amount;
  }

  return { dailyStroops, weeklyStroops };
}

export function findLimitBreaches(amountStroops, settings, totals) {
  const breaches = [];
  const amount = BigInt(amountStroops);

  for (const period of ["daily", "weekly"]) {
    const limit = settings[`${period}Limit`];
    if (limit === "" || limit === null || limit === undefined) continue;

    const limitStroops = parseXlmToStroops(limit);
    if (totals[`${period}Stroops`] + amount > limitStroops) {
      breaches.push({
        period,
        limitStroops,
        projectedStroops: totals[`${period}Stroops`] + amount,
      });
    }
  }

  return breaches;
}

export function createReviewWarnings({
  amountStroops,
  contacts,
  now,
  purpose,
  recipient,
  settings,
  transactions,
  walletAddress,
}) {
  const warnings = [];
  for (const term of findRiskTerms(purpose)) {
    warnings.push({
      key: `purpose:${term}`,
      text: `Your purpose includes “${term},” a phrase often used in payment scams. Verify the request independently.`,
    });
  }

  const totals = calculateSpendTotals(transactions, now, walletAddress);
  for (const breach of findLimitBreaches(amountStroops, settings, totals)) {
    warnings.push({
      key: `limit:${breach.period}`,
      text: `This send would exceed your ${breach.period} local limit: ${formatStroops(breach.projectedStroops)} of ${formatStroops(breach.limitStroops)} XLM.`,
    });
  }

  for (const contact of findLookalikeContacts(recipient, contacts)) {
    warnings.push({
      key: `lookalike:${contact.address}`,
      text: `This address is not an exact match for saved contact “${contact.name}” but shares a similar address segment. Compare the full address carefully.`,
    });
  }

  return warnings;
}

export function findLookalikeContacts(recipient, contacts) {
  const normalizedRecipient = recipient.trim().toUpperCase();
  if (contacts.some((contact) => contact.address.toUpperCase() === normalizedRecipient)) {
    return [];
  }

  return contacts.filter((contact) => {
    const trusted = contact.address.toUpperCase();
    const sameSuffix = trusted.slice(-4) === normalizedRecipient.slice(-4);
    const sameLeadingSegment =
      trusted.startsWith("G") &&
      normalizedRecipient.startsWith("G") &&
      trusted.slice(1, 5) === normalizedRecipient.slice(1, 5);
    return sameSuffix || sameLeadingSegment;
  });
}

export function getLocalDateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function calculatePesoEstimate(amountStroops, rate, dailyFoodBudgetPhp) {
  const xlmPhpRate = Number(rate);
  const foodBudget = Number(dailyFoodBudgetPhp);
  if (!Number.isFinite(xlmPhpRate) || xlmPhpRate <= 0) return null;

  const php = Number(formatStroops(BigInt(amountStroops))) * xlmPhpRate;
  return {
    php,
    foodDays:
      Number.isFinite(foodBudget) && foodBudget > 0 ? php / foodBudget : undefined,
  };
}
