import { createHash } from "node:crypto";

const retention = 7 * 24 * 60 * 60 * 1000;
export const receiptCutoff = () => Date.now() - retention;

export const validKey = (value) =>
  typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);

export const fingerprint = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

// Only commands and reservations carry client timestamps. Native batches
// use the host clock and retain unresolved receipts regardless of age.
export function commandTimeError(created) {
  if (!Number.isSafeInteger(created) || created > Date.now() + 60000)
    return 400;
  return created < receiptCutoff() ? 410 : null;
}
