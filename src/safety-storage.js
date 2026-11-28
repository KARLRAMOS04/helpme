const STORAGE_PREFIX = "dikolam.wallet-safety.mainnet.v2.";

export function createEmptyWalletData() {
  return {
    settings: {
      dailyLimit: "",
      weeklyLimit: "",
      xlmPhpRate: "",
      foodBudgetPhp: "",
    },
    contacts: [],
    transactions: [],
  };
}

function storageKey(walletAddress) {
  if (!walletAddress) throw new Error("A connected wallet is required to access saved data.");
  return `${STORAGE_PREFIX}${walletAddress}`;
}

export function loadWalletData(walletAddress) {
  let raw;
  try {
    raw = localStorage.getItem(storageKey(walletAddress));
  } catch (error) {
    throw new Error("Local storage is unavailable. Check your browser privacy settings.", {
      cause: error,
    });
  }

  if (raw === null) return createEmptyWalletData();

  try {
    const data = JSON.parse(raw);
    const settings = data?.settings;
    const validSettings =
      settings &&
      ["dailyLimit", "weeklyLimit", "xlmPhpRate", "foodBudgetPhp"].every(
        (key) => typeof settings[key] === "string",
      );
    const validContacts =
      Array.isArray(data?.contacts) &&
      data.contacts.every(
        (contact) =>
          contact &&
          typeof contact.name === "string" &&
          typeof contact.address === "string",
      );
    const validTransactions =
      Array.isArray(data?.transactions) &&
      data.transactions.every(
        (transaction) =>
          transaction &&
          typeof transaction.walletAddress === "string" &&
          typeof transaction.to === "string" &&
          /^\d+$/.test(transaction.amountStroops) &&
          ["pending", "success", "failed"].includes(transaction.status) &&
          typeof transaction.createdAt === "string" &&
          (transaction.hash === null || typeof transaction.hash === "string") &&
          (transaction.confirmedAt === null || typeof transaction.confirmedAt === "string") &&
          typeof transaction.note === "string",
      );
    if (
      !data ||
      typeof data !== "object" ||
      !validSettings ||
      !validContacts ||
      !validTransactions
    ) {
      throw new Error("Saved wallet data has an unexpected format.");
    }

    return data;
  } catch (error) {
    throw new Error("Could not read saved wallet data. Clear this app's local storage to reset it.", {
      cause: error,
    });
  }
}

export function saveWalletData(walletAddress, data) {
  try {
    localStorage.setItem(storageKey(walletAddress), JSON.stringify(data));
  } catch (error) {
    throw new Error("Could not save your settings in this browser.", { cause: error });
  }
}
