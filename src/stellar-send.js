import {
  Asset,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
} from "@stellar/stellar-sdk/base";
import { StellarWalletsKit } from "@creit-tech/stellar-wallets-kit/sdk";
import { formatStroops } from "./safety.js";

export const MAINNET_PASSPHRASE = Networks.PUBLIC;

let horizonServer;

async function getHorizonServer() {
  if (!horizonServer) {
    const { Horizon } = await import("@stellar/stellar-sdk");
    horizonServer = new Horizon.Server("https://horizon.stellar.org");
  }
  return horizonServer;
}

export function isValidStellarAddress(address) {
  return StrKey.isValidEd25519PublicKey(address.trim());
}

export async function getMainnetBaseFee() {
  return (await getHorizonServer()).fetchBaseFee();
}

export async function getMainnetNativeBalance(address) {
  const account = await (await getHorizonServer()).loadAccount(address);
  const nativeBalance = account.balances.find((balance) => balance.asset_type === "native");
  return nativeBalance?.balance ?? "0";
}

export async function buildXlmPayment({
  walletAddress,
  destination,
  amountStroops,
  baseFee,
}) {
  const network = await StellarWalletsKit.getNetwork();
  if (network.networkPassphrase !== MAINNET_PASSPHRASE) {
    throw new Error("Wallet network mismatch. Connect a wallet configured for Stellar Mainnet.");
  }

  const activeWallet = await StellarWalletsKit.getAddress();
  if (activeWallet.address !== walletAddress) {
    throw new Error("The connected wallet changed. Review the send details again.");
  }

  const account = await (await getHorizonServer()).loadAccount(walletAddress);
  const transaction = new TransactionBuilder(account, {
    fee: String(baseFee),
    networkPassphrase: MAINNET_PASSPHRASE,
  })
    .addOperation(
      Operation.payment({
        destination: destination.trim(),
        asset: Asset.native(),
        amount: formatStroops(amountStroops),
      }),
    )
    .setTimeout(180)
    .build();

  return transaction;
}

export async function signXlmPayment(transaction, walletAddress, destination, amountStroops) {
  const { signedTxXdr, signerAddress } = await StellarWalletsKit.signTransaction(
    transaction.toXDR(),
    {
      networkPassphrase: MAINNET_PASSPHRASE,
      address: walletAddress,
    },
  );

  if (signerAddress && signerAddress !== walletAddress) {
    throw new Error("The wallet signed with a different address. The transaction was not submitted.");
  }

  const signedTransaction = TransactionBuilder.fromXDR(signedTxXdr, MAINNET_PASSPHRASE);
  const [payment] = signedTransaction.operations;
  if (
    signedTransaction.source !== walletAddress ||
    signedTransaction.operations.length !== 1 ||
    payment.type !== "payment" ||
    payment.destination !== destination.trim() ||
    payment.asset.type !== "native" ||
    payment.amount !== formatStroops(amountStroops)
  ) {
    throw new Error("The signed transaction differs from the reviewed payment. It was not submitted.");
  }

  return signedTransaction;
}

export async function submitSignedPayment(transaction) {
  const result = await (await getHorizonServer()).submitTransaction(transaction);
  return { hash: result.hash };
}

export async function waitForTransaction(hash, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    try {
      const transaction = await (await getHorizonServer())
        .transactions()
        .transaction(hash)
        .call();
      if (transaction.successful) return transaction;
      const error = new Error("The Stellar Mainnet transaction did not succeed.");
      error.name = "ConfirmedTransactionFailure";
      throw error;
    } catch (error) {
      if (error?.response?.status !== 404) throw error;
    }

    await new Promise((resolve) => setTimeout(resolve, 3_000));
  }

  throw new Error("The transaction was submitted but is not confirmed yet. Check its hash before retrying.");
}
