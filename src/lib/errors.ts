type ErrorLike = {
  code?: number | string;
  details?: string;
  message?: string;
  metaMessages?: string[];
  name?: string;
  reason?: string;
  shortMessage?: string;
  status?: number;
  statusCode?: number;
  cause?: unknown;
};

function asErrorLike(error: unknown): ErrorLike {
  if (typeof error === "object" && error !== null) return error as ErrorLike;
  return { message: String(error) };
}

function errorChain(error: unknown) {
  const values: ErrorLike[] = [];
  let current: unknown = error;

  for (let depth = 0; depth < 5 && current; depth += 1) {
    const item = asErrorLike(current);
    values.push(item);
    current = item.cause;
  }

  return values;
}

export function getErrorCode(error: unknown) {
  return errorChain(error).find(
    (item) => typeof item.code === "number" || typeof item.code === "string",
  )?.code;
}

export function getErrorMessage(error: unknown) {
  return errorChain(error)
    .flatMap((item) => [
      item.shortMessage,
      item.details,
      item.message,
      ...(item.metaMessages ?? []),
    ])
    .filter((value): value is string => Boolean(value))
    .join(" ")
    .toLowerCase();
}

export function isExplicitWalletRejection(error: unknown) {
  const code = getErrorCode(error);
  const message = getErrorMessage(error);
  return code === 4001 ||
    message.includes("user rejected") ||
    message.includes("user denied") ||
    message.includes("rejected the request");
}

function getHttpStatus(error: unknown) {
  for (const item of errorChain(error)) {
    if (typeof item.status === "number") return item.status;
    if (typeof item.statusCode === "number") return item.statusCode;
  }
  return undefined;
}

export function toUserFacingError(
  error: unknown,
  options: { transactionSubmitted?: boolean } = {},
) {
  const code = getErrorCode(error);
  const message = getErrorMessage(error);
  const httpStatus = getHttpStatus(error);
  const reason = errorChain(error).find(
    (item) => typeof item.reason === "string",
  )?.reason;
  const historyError = errorChain(error).find(
    (item) => item.name === "BatchHistoryError",
  );

  if (options.transactionSubmitted) {
    return "The transaction was submitted, but its final status could not be verified. Do not retry; review the transaction hash in ArcScan.";
  }

  if (isExplicitWalletRejection(error)) {
    return "The request was rejected in your wallet. No payment was sent.";
  }

  if (
    historyError &&
    (reason === "quota" ||
      reason === "unavailable" ||
      reason === "corrupt" ||
      reason === "unsupported_version")
  ) {
    return historyError.message ??
      "Local transaction history is unavailable. No payment was sent.";
  }

  if (
    message.includes("insufficient funds") ||
    message.includes("exceeds the balance")
  ) {
    return "Your Arc balance is not enough to cover both the payments and gas.";
  }

  if (
    message.includes("chain not configured") ||
    message.includes("chain mismatch") ||
    message.includes("wrong chain")
  ) {
    return "Switch your wallet to Arc Testnet before continuing.";
  }

  if (reason === "unsupported_chain") {
    return "Only Arc Testnet is supported. Switch networks before continuing.";
  }

  if (reason === "untrusted_contract" || reason === "unsafe_calldata") {
    return "BatchPayArc blocked a transaction that did not match the allowlisted Arc contracts and transfer format.";
  }

  if (
    reason === "invalid_address" ||
    reason === "invalid_amount" ||
    reason === "invalid_batch_size"
  ) {
    return "The batch failed its local safety checks. Review every recipient and amount.";
  }

  if (reason === "invalid_balance") {
    return "Arc returned invalid gas or balance data. No transaction was submitted.";
  }

  if (reason === "receipt_too_large") {
    return "The receipt exceeded the safe verification limit. Review the transaction in ArcScan before retrying.";
  }

  if (
    code === 4902 ||
    message.includes("unrecognized chain") ||
    message.includes("unknown chain")
  ) {
    return "Arc Testnet is not configured in your wallet. Approve the add-network request and try again.";
  }

  if (
    httpStatus === 429 ||
    code === -32011 ||
    message.includes("request limit reached") ||
    message.includes("too many requests") ||
    message.includes("rate limit") ||
    message.includes("status: 429")
  ) {
    return "Arc's public RPC endpoints are busy. BatchPayArc has automatic failover; please try again in a moment.";
  }

  if (
    message.includes("provider not found") ||
    message.includes("connector not connected") ||
    message.includes("no provider")
  ) {
    return "No compatible browser wallet was found. Unlock MetaMask or Rabby, then reconnect.";
  }

  if (message.includes("arc contract bytecode missing")) {
    return "Arc contract verification failed. Do not submit a transaction; check the selected network and try again.";
  }

  if (
    message.includes("execution reverted") ||
    message.includes("contract function execution error") ||
    message.includes("call exception")
  ) {
    return "The batch simulation reverted. Check the sender balance and every recipient before trying again.";
  }

  if (message.includes("timeout") || message.includes("timed out")) {
    return "Arc Testnet did not respond in time. If a transaction hash exists, check it in ArcScan before retrying.";
  }

  if (
    message.includes("failed to fetch") ||
    message.includes("http request failed") ||
    message.includes("network error") ||
    message.includes("network request") ||
    message.includes("cors")
  ) {
    return "Arc Testnet could not be reached. Check your connection and try again; no transaction was submitted.";
  }

  return "The wallet or Arc RPC returned an unsupported error. Reopen your wallet and try again; no transaction was submitted.";
}
