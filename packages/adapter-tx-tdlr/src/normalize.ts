import { hasUtcExpirationPassed, type AdapterWarning, type NormalizedLicenseStatus, type TradeCategory } from "@opentrade-registry/core";
import type { TexasTdlrRow } from "./map.js";

export type TexasTdlrLicenseRelevance = "trade_relevant" | "possibly_trade_relevant" | "not_trade_relevant" | "unknown";

export function normalizeTexasTdlrStatus(
  input: { expirationDate?: string | null },
  evaluatedAt: string | null = new Date().toISOString(),
): {
  normalized: NormalizedLicenseStatus;
  isCurrent: boolean | null;
} {
  const expired = hasUtcExpirationPassed(input.expirationDate, evaluatedAt);
  if (expired === null) return { normalized: "unknown", isCurrent: null };
  return expired ? { normalized: "expired", isCurrent: false } : { normalized: "active", isCurrent: true };
}

export function mapTexasTdlrTradeCategory(licenseType: string | null | undefined): TradeCategory {
  const normalized = licenseType?.toLowerCase() ?? "";
  if (normalized.includes("air conditioning") || normalized.includes("refrigeration")) {
    return "hvac";
  }

  if (normalized.includes("electrical") || normalized.includes("electrician")) {
    return "electrical";
  }

  if (normalized.includes("water well")) {
    return "other";
  }

  return "unknown";
}

export function classifyTexasTdlrLicenseRelevance(licenseType: string | null | undefined): TexasTdlrLicenseRelevance {
  const normalized = licenseType?.toLowerCase() ?? "";
  if (!normalized) {
    return "unknown";
  }

  if (
    normalized.includes("air conditioning") ||
    normalized.includes("refrigeration") ||
    normalized.includes("electrical") ||
    normalized.includes("electrician") ||
    normalized.includes("water well")
  ) {
    return "trade_relevant";
  }

  if (normalized.includes("contractor") || normalized.includes("technician") || normalized.includes("installer")) {
    return "possibly_trade_relevant";
  }

  if (
    normalized.includes("barber") ||
    normalized.includes("cosmetology") ||
    normalized.includes("auctioneer") ||
    normalized.includes("driver") ||
    normalized.includes("tow")
  ) {
    return "not_trade_relevant";
  }

  return "unknown";
}

export function buildTexasTdlrWarnings(row: TexasTdlrRow): AdapterWarning[] {
  const warnings: AdapterWarning[] = [];
  const relevance = classifyTexasTdlrLicenseRelevance(row.licenseType);

  if (!row.licenseNumber) {
    warnings.push({
      code: "missing_license_number",
      message: "Texas TDLR row is missing a license number.",
      recordFingerprint: row.fingerprint,
    });
  }

  if (mapTexasTdlrTradeCategory(row.licenseType) === "unknown") {
    warnings.push({
      code: "unknown_license_type",
      message: `Texas TDLR license type is not categorized yet: ${row.licenseType || "(blank)"}.`,
      recordFingerprint: row.fingerprint,
    });
  }

  if (relevance === "not_trade_relevant") {
    warnings.push({
      code: "non_trade_license_type",
      message: `Texas TDLR license type appears outside contractor and skilled-trade scope: ${row.licenseType}.`,
      recordFingerprint: row.fingerprint,
    });
  }

  if (!row.expirationDate) {
    warnings.push({
      code: "missing_or_unparsed_expiration_date",
      message: "Texas TDLR row is missing a parseable expiration date.",
      recordFingerprint: row.fingerprint,
    });
  }

  return warnings;
}
