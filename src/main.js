import { StellarWalletsKit } from "@creit-tech/stellar-wallets-kit/sdk";
import { defaultModules } from "@creit-tech/stellar-wallets-kit/modules/utils";
import {
  KitEventType,
  Networks,
  SwkAppDarkTheme,
} from "@creit-tech/stellar-wallets-kit/types";
import {
  buildXlmPayment,
  getMainnetBaseFee,
  getMainnetNativeBalance,
  isValidStellarAddress,
  signXlmPayment,
  submitSignedPayment,
  waitForTransaction,
} from "./stellar-send.js";
import {
  calculatePesoEstimate,
  calculateSpendTotals,
  createReviewWarnings,
  formatStroops,
  parseXlmToStroops,
  requiresCoolingOff,
} from "./safety.js";
import {
  createEmptyWalletData,
  loadWalletData,
  saveWalletData,
} from "./safety-storage.js";
import "./style.css";

const connectionTitle = document.querySelector("#connection-title");
const connectionDetail = document.querySelector("#connection-detail");
const connectionStatus = document.querySelector("#status-message");
const copyButton = document.querySelector("#copy-address");
const sendForm = document.querySelector("#send-form");
const sendStatus = document.querySelector("#send-status");
const reviewStatus = document.querySelector("#review-status");
const reviewScreen = document.querySelector("#review-screen");
const fundingAddress = document.querySelector("#funding-address");
const fundingStatus = document.querySelector("#funding-status");
const toolTabs = document.querySelector(".tool-tabs");
const toolViews = [...document.querySelectorAll("[data-tool-view]")];
const dashboard = document.querySelector(".dashboard");
const intro = document.querySelector(".intro");

let walletAddress;
let walletData;
let storageReady = false;
let activeView = "send";
let activeReview;
let countdownInterval;
let isPreparing = false;
let isSubmitting = false;
let reviewSequence = 0;
let balanceRequest = 0;
let displayedFundingAddress;

StellarWalletsKit.init({
  modules: defaultModules(),
  network: Networks.PUBLIC,
  theme: {
    ...SwkAppDarkTheme,
    background: "#171a15",
    "background-secondary": "#20231d",
    "foreground-strong": "#f4f4ed",
    foreground: "#e7e9df",
    "foreground-secondary": "#b2b7aa",
    primary: "#b7f36b",
    "primary-foreground": "#171a15",
    border: "rgba(255, 255, 255, 0.12)",
    shadow: "0 18px 50px rgba(0, 0, 0, 0.35)",
    "border-radius": "1rem",
    "font-family": "Inter, sans-serif",
  },
});

function setMessage(element, message, error = false) {
  element.textContent = message;
  element.classList.toggle("error", error);
}

function setTransactionLinkMessage(message, hash, error = false) {
  reviewStatus.replaceChildren(document.createTextNode(`${message} `));
  const link = document.createElement("a");
  link.href = `https://stellar.expert/explorer/public/tx/${hash}`;
  link.target = "_blank";
  link.rel = "noreferrer";
  link.textContent = "View on Stellar explorer";
  reviewStatus.append(link);
  reviewStatus.classList.toggle("error", error);
}

function setConnectedPresentation(address) {
  walletAddress = address;
  connectionTitle.textContent = "Wallet connected · Mainnet";
  connectionDetail.textContent = `${address.slice(0, 8)}…${address.slice(-6)}`;
  copyButton.disabled = false;
}

function renderAvailability() {
  const ready = Boolean(walletAddress && walletData && storageReady);
  const confirmButton = document.querySelector("#confirm-send");
  const reviewButton = document.querySelector("#review-send");
  for (const selector of [
    "#recipient-contact",
    "#recipient-address",
    "#send-amount",
    "#transaction-note",
    "#send-purpose",
    "#review-send",
    "#daily-limit",
    "#weekly-limit",
    "#xlm-php-rate",
    "#food-budget",
    "#contact-name",
    "#contact-address",
  ]) {
    const element = document.querySelector(selector);
    if (element) element.disabled = !ready || isSubmitting || isPreparing;
  }
  document.querySelector("#settings-form button").disabled = !ready || isSubmitting;
  document.querySelector("#reality-form button").disabled = !ready || isSubmitting;
  document.querySelector("#contact-form button").disabled = !ready || isSubmitting;
  document.querySelector("#copy-funding-address").disabled = !walletAddress;
  document.querySelector("#refresh-balance").disabled = !walletAddress || isSubmitting;
  confirmButton.disabled =
    !activeReview || isSubmitting || !reviewCanContinue(activeReview);
  confirmButton.classList.toggle("is-loading", isSubmitting);
  reviewButton.classList.toggle("is-loading", isPreparing);
  document.querySelector("#mainnet-ack").disabled = !activeReview || isSubmitting;

  for (const tab of toolTabs.querySelectorAll("button")) {
    tab.disabled = isSubmitting || isPreparing;
  }
}

function resetWalletData() {
  walletData = null;
  storageReady = false;
  renderContacts();
  renderActivity();
  renderLimits();
  renderRealityView();
  renderFunding();
  renderAvailability();
}

function cancelReview(message = "") {
  if (countdownInterval) {
    clearInterval(countdownInterval);
    countdownInterval = undefined;
  }
  activeReview = undefined;
  reviewScreen.hidden = true;
  intro.hidden = false;
  dashboard.hidden = false;
  toolTabs.hidden = false;
  toolViews.find((view) => view.dataset.toolView === activeView).hidden = false;
  if (message) setMessage(sendStatus, message);
  renderAvailability();
}

function showConnected(address) {
  if (walletAddress && walletAddress !== address) {
    cancelReview("Wallet changed. Review the send details again before continuing.");
  }

  setConnectedPresentation(address);
  try {
    walletData = loadWalletData(address);
    storageReady = true;
    setMessage(connectionStatus, "Connected to Stellar Mainnet.");
    setMessage(sendStatus, "");
  } catch (error) {
    walletData = null;
    storageReady = false;
    setMessage(connectionStatus, error.message, true);
    setMessage(sendStatus, error.message, true);
    console.error("Could not load wallet safety settings:", error);
  }
  renderAllWalletData();
  void refreshMainnetBalance();
}

function showDisconnected() {
  const hadWallet = Boolean(walletAddress);
  const wasSubmitting = isSubmitting;
  const submittedHash = activeReview?.submittedHash;
  if (activeReview) {
    cancelReview("Wallet disconnected. The review and any countdown were cancelled.");
  }
  walletAddress = undefined;
  balanceRequest += 1;
  resetWalletData();
  connectionTitle.textContent = "Your wallet, your way";
  connectionDetail.textContent = "Connect to see your Stellar address here.";
  copyButton.disabled = true;
  setMessage(connectionStatus, "");
  if (hadWallet) {
    if (submittedHash) {
      setMessage(
        sendStatus,
        `Wallet disconnected during confirmation. Check Mainnet transaction ${submittedHash} before retrying.`,
        true,
      );
    } else if (wasSubmitting) {
      setMessage(
        sendStatus,
        "Wallet disconnected during processing. Check wallet activity before retrying.",
        true,
      );
    } else {
      setMessage(sendStatus, "Wallet disconnected. Review and countdown cancelled; no transaction was built.");
    }
  }
}

function renderAllWalletData() {
  renderSettings();
  renderContacts();
  renderActivity();
  renderLimits();
  renderRealityView();
  renderFunding();
  renderAvailability();
}

function renderFunding() {
  if (walletAddress === displayedFundingAddress) return;
  displayedFundingAddress = walletAddress;
  fundingAddress.textContent =
    walletAddress ?? "Connect a Stellar Mainnet wallet to see its receive address.";
  document.querySelector("#mainnet-balance").textContent = walletAddress
    ? "Not refreshed"
    : "Not connected";
  setMessage(fundingStatus, "");
}

async function refreshMainnetBalance() {
  if (!walletAddress) return;
  const address = walletAddress;
  const requestId = ++balanceRequest;
  const refreshButton = document.querySelector("#refresh-balance");
  refreshButton.disabled = true;
  refreshButton.classList.add("is-loading");
  setMessage(fundingStatus, "Reading the Stellar Mainnet ledger…");

  try {
    const balance = await getMainnetNativeBalance(address);
    if (requestId !== balanceRequest || walletAddress !== address) return;
    document.querySelector("#mainnet-balance").textContent = `${balance} XLM`;
    setMessage(
      fundingStatus,
      "Ledger balance updated. The amount available to send may be lower because account reserves and network fees apply.",
    );
  } catch (error) {
    if (requestId !== balanceRequest || walletAddress !== address) return;
    if (error?.response?.status === 404) {
      document.querySelector("#mainnet-balance").textContent = "No funded account found";
      setMessage(
        fundingStatus,
        "No funded Mainnet account was found at this address yet. Check the provider's account-creation and minimum-funding requirements.",
        true,
      );
    } else {
      setMessage(
        fundingStatus,
        error.message || "Could not read the Stellar Mainnet balance.",
        true,
      );
    }
  } finally {
    if (requestId === balanceRequest) {
      refreshButton.disabled = !walletAddress || isSubmitting;
      refreshButton.classList.remove("is-loading");
    }
  }
}

function renderSettings() {
  const settings = walletData?.settings;
  document.querySelector("#daily-limit").value = settings?.dailyLimit ?? "";
  document.querySelector("#weekly-limit").value = settings?.weeklyLimit ?? "";
  document.querySelector("#xlm-php-rate").value = settings?.xlmPhpRate ?? "";
  document.querySelector("#food-budget").value = settings?.foodBudgetPhp ?? "";
}

function renderContacts() {
  const list = document.querySelector("#contact-list");
  const select = document.querySelector("#recipient-contact");
  list.replaceChildren();
  select.replaceChildren(new Option("Use a new address", ""));

  if (!walletData) {
    list.append(document.createTextNode("Connect a wallet to save trusted addresses."));
    return;
  }

  for (const contact of walletData.contacts) {
    const option = new Option(contact.name, contact.address);
    select.add(option);

    const item = document.createElement("li");
    const detail = document.createElement("span");
    detail.textContent = `${contact.name} · ${contact.address.slice(0, 7)}…${contact.address.slice(-5)}`;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "remove-contact";
    remove.dataset.address = contact.address;
    remove.textContent = "Remove";
    remove.setAttribute("aria-label", `Remove trusted address ${contact.name}`);
    item.append(detail, remove);
    list.append(item);
  }

  if (walletData.contacts.length === 0) {
    list.append(document.createTextNode("No trusted addresses saved yet."));
  }
}

function renderActivity() {
  const list = document.querySelector("#transaction-list");
  const search = document.querySelector("#history-search").value.trim().toLowerCase();
  list.replaceChildren();

  if (!walletData) {
    document.querySelector("#activity-count").textContent = "0 confirmed";
    list.append(document.createTextNode("Connect a wallet to see activity saved for it."));
    return;
  }

  const transactions = [...walletData.transactions].sort(
    (first, second) =>
      new Date(second.confirmedAt ?? second.createdAt) -
      new Date(first.confirmedAt ?? first.createdAt),
  );
  const confirmedCount = transactions.filter((item) => item.status === "success").length;
  document.querySelector("#activity-count").textContent = `${confirmedCount} confirmed`;
  const matching = transactions.filter((item) =>
    [item.note, item.to, item.hash, formatStroops(BigInt(item.amountStroops))]
      .join(" ")
      .toLowerCase()
      .includes(search),
  );

  if (matching.length === 0) {
    list.append(
      document.createTextNode(
        transactions.length ? "No transactions match that search." : "No sends recorded for this wallet yet.",
      ),
    );
    return;
  }

  for (const transaction of matching) {
    const item = document.createElement("li");
    item.className = "transaction-item";
    const summary = document.createElement("div");
    summary.className = "transaction-summary";
    const heading = document.createElement("strong");
    heading.textContent = `${formatStroops(BigInt(transaction.amountStroops))} XLM`;
    const status = document.createElement("span");
    status.className = `transaction-status ${transaction.status}`;
    status.textContent =
      transaction.status === "success"
        ? "Confirmed"
        : transaction.status === "pending"
          ? "Submitted · waiting for confirmation"
          : "Not confirmed";
    const detail = document.createElement("span");
    detail.textContent = `${transaction.note || "Unlabeled send"} · to ${transaction.to.slice(0, 8)}…${transaction.to.slice(-6)}`;
    summary.append(heading, status, detail);

    const link = document.createElement("a");
    link.className = "transaction-hash";
    link.target = "_blank";
    link.rel = "noreferrer";
    if (typeof transaction.hash === "string" && /^[0-9a-f]{64}$/i.test(transaction.hash)) {
      link.href = `https://stellar.expert/explorer/public/tx/${transaction.hash}`;
      link.textContent = `${transaction.hash.slice(0, 10)}… ↗`;
    } else {
      link.textContent = "Hash unavailable";
      link.removeAttribute("href");
    }

    item.append(summary, link);
    list.append(item);
  }
}

function renderLimits() {
  const summary = document.querySelector("#limit-summary");
  if (!walletData || !walletAddress) {
    summary.textContent = "Connect a wallet to set limits.";
    return;
  }

  const totals = calculateSpendTotals(walletData.transactions, new Date(), walletAddress);
  const daily = formatStroops(totals.dailyStroops);
  const weekly = formatStroops(totals.weeklyStroops);
  const dailyLimit = walletData.settings.dailyLimit;
  const weeklyLimit = walletData.settings.weeklyLimit;
  summary.textContent = `Today: ${daily}${dailyLimit ? ` / ${dailyLimit}` : ""} XLM · Monday–Sunday: ${weekly}${weeklyLimit ? ` / ${weeklyLimit}` : ""} XLM.`;
}

function renderRealityView() {
  const amountInput = document.querySelector("#send-amount").value.trim();
  const pesoOutput = document.querySelector("#php-estimate");
  const foodOutput = document.querySelector("#food-estimate");

  if (!amountInput || !walletData?.settings.xlmPhpRate) {
    pesoOutput.textContent = "Peso estimate — set your rate below";
    foodOutput.textContent = "Food days —";
    return;
  }

  try {
    const estimate = calculatePesoEstimate(
      parseXlmToStroops(amountInput),
      walletData.settings.xlmPhpRate,
      walletData.settings.foodBudgetPhp,
    );
    if (!estimate) throw new Error("Enter a valid XLM-to-PHP rate.");
    pesoOutput.textContent = `≈ ${new Intl.NumberFormat("en-PH", {
      style: "currency",
      currency: "PHP",
      maximumFractionDigits: 2,
    }).format(estimate.php)} · your rate`;
    foodOutput.textContent =
      estimate.foodDays !== undefined
        ? `≈ ${estimate.foodDays.toFixed(1)} food days`
        : "Food days — set a daily budget";
  } catch {
    pesoOutput.textContent = "Peso estimate — enter a valid XLM amount";
    foodOutput.textContent = "Food days —";
  }
}

function readFormSnapshot() {
  if (!walletAddress || !walletData || !storageReady) {
    throw new Error("Connect a wallet and enable local storage before sending.");
  }

  const recipient = document.querySelector("#recipient-address").value.trim();
  if (!isValidStellarAddress(recipient)) {
    throw new Error("Enter a valid Stellar public address beginning with G.");
  }

  const amountStroops = parseXlmToStroops(document.querySelector("#send-amount").value);
  if (amountStroops <= 0n) throw new Error("The send amount must be greater than zero.");
  if (amountStroops > 9_223_372_036_854_775_807n) {
    throw new Error("The amount is above Stellar's supported XLM payment range.");
  }

  const purpose = document.querySelector("#send-purpose").value.trim();
  if (!purpose) throw new Error("Enter a purpose before reviewing the send.");

  return {
    walletAddress,
    recipient,
    amountStroops,
    purpose,
    note: document.querySelector("#transaction-note").value.trim(),
  };
}

function createWarnings(snapshot, data) {
  return createReviewWarnings({
    amountStroops: snapshot.amountStroops,
    contacts: data.contacts,
    now: new Date(),
    purpose: snapshot.purpose,
    recipient: snapshot.recipient,
    settings: data.settings,
    transactions: data.transactions,
    walletAddress: snapshot.walletAddress,
  });
}

function showReview(snapshot, baseFee, warnings) {
  activeReview = {
    id: ++reviewSequence,
    ...snapshot,
    baseFee,
    warnings,
    acknowledged: new Set(),
    countdownDone: !requiresCoolingOff(snapshot.amountStroops),
    deadline: undefined,
    submittedHash: undefined,
    completed: false,
  };

  document.querySelector("#review-sender").textContent = snapshot.walletAddress;
  document.querySelector("#review-recipient").textContent = snapshot.recipient;
  document.querySelector("#review-amount").textContent =
    `${formatStroops(snapshot.amountStroops)} XLM`;
  document.querySelector("#review-purpose").textContent = snapshot.purpose;
  document.querySelector("#review-note").textContent = snapshot.note || "No label";
  document.querySelector("#review-fee").textContent =
    `~${formatStroops(BigInt(baseFee))} XLM (Mainnet estimate)`;

  const exactContact = walletData.contacts.find(
    (contact) => contact.address.toUpperCase() === snapshot.recipient.toUpperCase(),
  );
  document.querySelector("#review-recipient-check").textContent = exactContact
    ? `Exact match: ${exactContact.name}`
    : "Not an exact match for a saved contact";

  renderWarningChecks(warnings);
  const coolingPanel = document.querySelector("#cooling-panel");
  coolingPanel.hidden = !requiresCoolingOff(snapshot.amountStroops);
  document.querySelector("#cancel-review").textContent =
    requiresCoolingOff(snapshot.amountStroops) ? "Cancel countdown" : "Cancel send";
  document.querySelector("#confirm-label").textContent = "Confirm in wallet";
  document.querySelector("#mainnet-ack").checked = false;
  setMessage(reviewStatus, "");

  intro.hidden = true;
  dashboard.hidden = true;
  toolTabs.hidden = true;
  for (const view of toolViews) view.hidden = true;
  reviewScreen.hidden = false;

  if (requiresCoolingOff(snapshot.amountStroops)) startCoolingOff();
  else renderAvailability();
  document.querySelector("#review-title").focus();
}

function renderWarningChecks(warnings) {
  const warningPanel = document.querySelector("#warning-panel");
  const list = document.querySelector("#review-warnings");
  list.replaceChildren();
  warningPanel.hidden = warnings.length === 0;

  for (const [index, warning] of warnings.entries()) {
    const item = document.createElement("li");
    item.className = "warning-item";
    const text = document.createElement("p");
    text.textContent = warning.text;
    const label = document.createElement("label");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.dataset.warningKey = warning.key;
    checkbox.id = `warning-confirm-${index}`;
    checkbox.addEventListener("change", () => {
      if (!activeReview) return;
      if (checkbox.checked) activeReview.acknowledged.add(warning.key);
      else activeReview.acknowledged.delete(warning.key);
      renderAvailability();
    });
    const confirmation = document.createElement("span");
    confirmation.textContent = "I checked this and still want to continue.";
    label.append(checkbox, confirmation);
    item.append(text, label);
    list.append(item);
  }
}

function reviewCanContinue(review) {
  const warningsConfirmed = review.warnings.every((warning) =>
    review.acknowledged.has(warning.key),
  );
  return review.countdownDone && warningsConfirmed && document.querySelector("#mainnet-ack").checked;
}

function startCoolingOff() {
  const panel = document.querySelector("#cooling-panel");
  const countdown = document.querySelector("#cooling-countdown");
  const cancel = document.querySelector("#cancel-review");
  panel.hidden = false;
  activeReview.deadline = Date.now() + 30_000;
  cancel.textContent = "Cancel countdown";

  const tick = () => {
    if (!activeReview) return;
    const remaining = Math.max(0, Math.ceil((activeReview.deadline - Date.now()) / 1000));
    countdown.textContent = remaining > 0 ? `${remaining}s` : "Ready";
    if (remaining === 0) {
      clearInterval(countdownInterval);
      countdownInterval = undefined;
      activeReview.countdownDone = true;
      cancel.textContent = "Cancel and edit";
      renderAvailability();
    }
  };

  tick();
  countdownInterval = setInterval(tick, 250);
  renderAvailability();
}

function sameSnapshot(first, second) {
  return Boolean(
    second &&
      first.walletAddress === second.walletAddress &&
      first.recipient === second.recipient &&
      first.amountStroops === second.amountStroops &&
      first.purpose === second.purpose &&
      first.note === second.note,
  );
}

for (const selector of [
  "#recipient-contact",
  "#recipient-address",
  "#send-amount",
  "#transaction-note",
  "#send-purpose",
]) {
  const field = document.querySelector(selector);
  for (const eventName of ["input", "change"]) {
    field.addEventListener(eventName, () => {
      if (!activeReview || isSubmitting) return;
      let currentSnapshot;
      try {
        currentSnapshot = readFormSnapshot();
      } catch {
        cancelReview("Send details changed. The countdown and confirmations were reset.");
        return;
      }
      if (!sameSnapshot(activeReview, currentSnapshot)) {
        cancelReview("Send details changed. The countdown and confirmations were reset.");
      }
    });
  }
}

function hasPendingDuplicate(snapshot) {
  return walletData.transactions.some(
    (transaction) =>
      transaction.status === "pending" &&
      transaction.to.toUpperCase() === snapshot.recipient.toUpperCase() &&
      transaction.amountStroops === snapshot.amountStroops.toString(),
  );
}

sendForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (isSubmitting || isPreparing || activeReview) return;

  let snapshot;
  try {
    snapshot = readFormSnapshot();
    if (hasPendingDuplicate(snapshot)) {
      throw new Error("An identical send is still unconfirmed. Check its transaction hash before retrying.");
    }
  } catch (error) {
    setMessage(sendStatus, error.message, true);
    return;
  }

  isPreparing = true;
  renderAvailability();
  setMessage(sendStatus, "Checking the Mainnet fee estimate…");
  try {
    const baseFee = await getMainnetBaseFee();
    if (walletAddress !== snapshot.walletAddress) {
      throw new Error("The wallet changed. Connect again and review the send.");
    }
    if (!sameSnapshot(snapshot, readFormSnapshot())) {
      throw new Error("Send details changed while preparing. Review them again.");
    }
    const warnings = createWarnings(snapshot, walletData);
    showReview(snapshot, baseFee, warnings);
  } catch (error) {
    setMessage(sendStatus, error.message || "Could not prepare the review.", true);
    console.error("Could not prepare Mainnet send review:", error);
  } finally {
    isPreparing = false;
    renderAvailability();
  }
});

document.querySelector("#confirm-send").addEventListener("click", async () => {
  if (isSubmitting || !activeReview) return;
  if (activeReview.completed) {
    cancelReview();
    activateView("activity");
    return;
  }
  if (activeReview.submittedHash) return;
  if (!reviewCanContinue(activeReview)) return;

  const review = activeReview;
  let latestData;
  try {
    if (walletAddress !== review.walletAddress) {
      throw new Error("Wallet changed. Cancel and review the send again.");
    }
    if (!sameSnapshot(review, readFormSnapshot())) {
      throw new Error("Send details changed. Cancel and review them again.");
    }
    latestData = loadWalletData(review.walletAddress);
    const latestWarnings = createWarnings(review, latestData);
    const originalKeys = review.warnings.map((warning) => warning.key).sort().join("|");
    const currentKeys = latestWarnings.map((warning) => warning.key).sort().join("|");
    if (originalKeys !== currentKeys) {
      walletData = latestData;
      renderAllWalletData();
      cancelReview("Your limits, contacts, or confirmed sends changed. Review the warnings again.");
      return;
    }
  } catch (error) {
    setMessage(reviewStatus, error.message, true);
    return;
  }

  isSubmitting = true;
  renderAvailability();
  document.querySelector("#confirm-label").textContent = "Preparing transaction…";

  try {
    const transaction = await buildXlmPayment({
      walletAddress: review.walletAddress,
      destination: review.recipient,
      amountStroops: review.amountStroops,
      baseFee: review.baseFee,
    });

    if (activeReview?.id !== review.id || walletAddress !== review.walletAddress) {
      throw new Error("Wallet disconnected or changed. The transaction was not signed or submitted.");
    }

    document.querySelector("#confirm-label").textContent = "Approve in your wallet";
    setMessage(reviewStatus, "Review the payment in your wallet. It will only be submitted after you approve it.");
    const signedTransaction = await signXlmPayment(
      transaction,
      review.walletAddress,
      review.recipient,
      review.amountStroops,
    );

    if (activeReview?.id !== review.id || walletAddress !== review.walletAddress) {
      throw new Error("Wallet disconnected or changed. The signed transaction was not submitted.");
    }

    document.querySelector("#confirm-label").textContent = "Submitting to Mainnet…";
    setMessage(reviewStatus, "Submitting the approved payment to Stellar Mainnet…");
    const submissionTime = new Date().toISOString();
    const { hash } = await submitSignedPayment(signedTransaction);
    review.submittedHash = hash;
    const record = {
      walletAddress: review.walletAddress,
      to: review.recipient,
      amountStroops: review.amountStroops.toString(),
      note: review.note,
      hash,
      status: "pending",
      createdAt: submissionTime,
      confirmedAt: null,
    };
    latestData.transactions.push(record);
    if (walletAddress === review.walletAddress) walletData = latestData;
    try {
      saveWalletData(review.walletAddress, latestData);
    } catch (error) {
      if (walletAddress === review.walletAddress) storageReady = false;
      setTransactionLinkMessage(
        "Submitted, but local history could not be saved. Verify this transaction before retrying.",
        hash,
        true,
      );
      console.error("Could not save pending transaction:", error);
    }
    if (walletAddress === review.walletAddress) renderAllWalletData();
    setTransactionLinkMessage("Submitted. Waiting for Mainnet confirmation.", hash);
    document.querySelector("#confirm-label").textContent = "Checking confirmation…";

    try {
      await waitForTransaction(hash);
    } catch (error) {
      if (error.name === "ConfirmedTransactionFailure") {
        record.status = "failed";
        try {
          saveWalletData(review.walletAddress, latestData);
        } catch (saveError) {
          if (walletAddress === review.walletAddress) storageReady = false;
          console.error("Could not save failed transaction status:", saveError);
        }
        setTransactionLinkMessage("The network reported that this transaction failed.", hash, true);
      } else {
        setTransactionLinkMessage(
          `${error.message} It is not counted until confirmed.`,
          hash,
          true,
        );
      }
      review.completed = true;
      document.querySelector("#confirm-label").textContent = "Close review";
      if (walletAddress === review.walletAddress) renderAllWalletData();
      return;
    }

    record.status = "success";
    record.confirmedAt = new Date().toISOString();
    review.completed = true;
    document.querySelector("#confirm-label").textContent = "View activity";
    try {
      saveWalletData(review.walletAddress, latestData);
      setTransactionLinkMessage("Confirmed on Stellar Mainnet.", hash);
    } catch (error) {
      if (walletAddress === review.walletAddress) storageReady = false;
      setTransactionLinkMessage(
        "Confirmed on Stellar Mainnet, but this browser could not save the local history.",
        hash,
        true,
      );
      console.error("Could not save confirmed transaction:", error);
    }
    if (walletAddress === review.walletAddress) {
      walletData = latestData;
      renderAllWalletData();
    }
  } catch (error) {
    setMessage(
      reviewStatus,
      error.message || "The transaction was not confirmed. No successful send was recorded.",
      true,
    );
    document.querySelector("#confirm-label").textContent = "Try again";
    console.error("Mainnet payment failed or was rejected:", error);
  } finally {
    isSubmitting = false;
    renderAvailability();
  }
});

document.querySelector("#cancel-review").addEventListener("click", () => {
  if (isSubmitting) return;
  cancelReview(
    activeReview?.deadline && !activeReview.countdownDone
      ? "Countdown cancelled. No transaction was built or signed."
      : "Review cancelled. No transaction was built or signed.",
  );
});

document.querySelector("#mainnet-ack").addEventListener("change", renderAvailability);

function activateView(name) {
  if (activeReview) cancelReview();
  activeView = name;
  for (const tab of toolTabs.querySelectorAll("[data-view-target]")) {
    const selected = tab.dataset.viewTarget === name;
    tab.classList.toggle("active", selected);
    tab.setAttribute("aria-selected", String(selected));
  }
  for (const view of toolViews) view.hidden = view.dataset.toolView !== name;
}

toolTabs.addEventListener("click", (event) => {
  const tab = event.target.closest("[data-view-target]");
  if (tab && !isSubmitting && !isPreparing) activateView(tab.dataset.viewTarget);
});

document.querySelector("#recipient-contact").addEventListener("change", (event) => {
  if (event.target.value) document.querySelector("#recipient-address").value = event.target.value;
});

for (const input of [
  "#send-amount",
  "#xlm-php-rate",
  "#food-budget",
]) {
  document.querySelector(input).addEventListener("input", renderRealityView);
}

document.querySelector("#settings-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!walletData || !walletAddress) return setMessage(sendStatus, "Connect a wallet first.", true);

  try {
    for (const id of ["#daily-limit", "#weekly-limit"]) {
      const value = document.querySelector(id).value.trim();
      if (value) parseXlmToStroops(value);
    }
    const rate = document.querySelector("#xlm-php-rate").value.trim();
    const budget = document.querySelector("#food-budget").value.trim();
    const decimalPattern = /^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/;
    if (rate && (!decimalPattern.test(rate) || Number(rate) <= 0)) {
      throw new Error("Enter a positive XLM-to-PHP rate with up to 6 decimal places.");
    }
    if (budget && (!decimalPattern.test(budget) || Number(budget) <= 0)) {
      throw new Error("Enter a positive daily food budget with up to 6 decimal places.");
    }

    walletData.settings.dailyLimit = document.querySelector("#daily-limit").value.trim();
    walletData.settings.weeklyLimit = document.querySelector("#weekly-limit").value.trim();
    walletData.settings.xlmPhpRate = rate;
    walletData.settings.foodBudgetPhp = budget;
    saveWalletData(walletAddress, walletData);
    renderAllWalletData();
    setMessage(sendStatus, "Spending and estimate settings saved for this wallet.");
  } catch (error) {
    setMessage(sendStatus, error.message, true);
  }
});

document.querySelector("#reality-form").addEventListener("submit", (event) => {
  event.preventDefault();
  document.querySelector("#settings-form").requestSubmit();
});

document.querySelector("#contact-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!walletData || !walletAddress) return setMessage(sendStatus, "Connect a wallet first.", true);

  const name = document.querySelector("#contact-name").value.trim();
  const address = document.querySelector("#contact-address").value.trim();
  if (!name) return setMessage(sendStatus, "Enter a name for this trusted address.", true);
  if (!isValidStellarAddress(address)) {
    return setMessage(sendStatus, "Enter a valid Stellar public address beginning with G.", true);
  }
  if (walletData.contacts.some((contact) => contact.address.toUpperCase() === address.toUpperCase())) {
    return setMessage(sendStatus, "That address is already in your trusted contacts.", true);
  }

  walletData.contacts.push({ name, address });
  try {
    saveWalletData(walletAddress, walletData);
    document.querySelector("#contact-form").reset();
    renderContacts();
    setMessage(sendStatus, `Saved ${name} as a trusted address for this wallet.`);
  } catch (error) {
    walletData.contacts.pop();
    setMessage(sendStatus, error.message, true);
  }
});

document.querySelector("#contact-list").addEventListener("click", (event) => {
  const button = event.target.closest("[data-address]");
  if (!button || !walletData || !walletAddress) return;
  const index = walletData.contacts.findIndex((contact) => contact.address === button.dataset.address);
  if (index < 0) return;

  const [removed] = walletData.contacts.splice(index, 1);
  try {
    saveWalletData(walletAddress, walletData);
    renderContacts();
    setMessage(sendStatus, `Removed ${removed.name} from this wallet's trusted contacts.`);
  } catch (error) {
    walletData.contacts.splice(index, 0, removed);
    setMessage(sendStatus, error.message, true);
  }
});

document.querySelector("#history-search").addEventListener("input", renderActivity);

document.querySelectorAll(".quiz-choice").forEach((button) => {
  button.addEventListener("click", () => {
    const quiz = button.closest("[data-quiz]");
    const feedback = quiz.querySelector(".quiz-feedback");
    const correct = button.dataset.answer === "scam";
    feedback.textContent = correct
      ? "Good catch. Pause and verify through a trusted channel."
      : "Not quite. Don’t trust a look-alike address or a message demanding a fee.";
    feedback.classList.toggle("correct", correct);
    feedback.classList.toggle("incorrect", !correct);
  });
});

window.addEventListener("storage", (event) => {
  if (!walletAddress || event.key !== `dikolam.wallet-safety.v1.${walletAddress}`) return;
  if (activeReview) {
    cancelReview("Wallet settings changed in another tab. Review the warnings again.");
  }
  try {
    walletData = event.newValue ? loadWalletData(walletAddress) : createEmptyWalletData();
    renderAllWalletData();
  } catch (error) {
    walletData = null;
    storageReady = false;
    setMessage(sendStatus, error.message, true);
    renderAvailability();
  }
});

copyButton.addEventListener("click", async () => {
  if (!walletAddress) return;

  try {
    await navigator.clipboard.writeText(walletAddress);
    setMessage(connectionStatus, "Wallet address copied.");
  } catch (error) {
    setMessage(connectionStatus, "Could not copy the address. Please copy it manually.", true);
    console.error("Failed to copy wallet address:", error);
  }
});

document.querySelector("#copy-funding-address").addEventListener("click", async () => {
  if (!walletAddress) return;
  try {
    await navigator.clipboard.writeText(walletAddress);
    setMessage(fundingStatus, "Mainnet receive address copied.");
  } catch (error) {
    setMessage(fundingStatus, "Could not copy the address. Please copy it manually.", true);
    console.error("Failed to copy Mainnet receive address:", error);
  }
});

document.querySelector("#refresh-balance").addEventListener("click", () => {
  void refreshMainnetBalance();
});

StellarWalletsKit.on(KitEventType.STATE_UPDATED, (event) => {
  if (event.payload.address) {
    showConnected(event.payload.address);
  } else {
    showDisconnected();
  }
});

StellarWalletsKit.on(KitEventType.DISCONNECT, showDisconnected);
StellarWalletsKit.createButton(document.querySelector("#wallet-kit-button"));
resetWalletData();
setMessage(connectionStatus, "Connect a wallet configured for Stellar Mainnet.");
