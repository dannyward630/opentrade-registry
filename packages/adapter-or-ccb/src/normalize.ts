import { hasUtcExpirationPassed, type AdapterWarning, type NormalizedLicenseStatus, type TradeCategory } from "@opentrade-registry/core";
import type { OregonCcbRow } from "./map.js";

export function normalizeOregonCcbStatus(
  row: OregonCcbRow,
  evaluatedAt: string | null = new Date().toISOString(),
): {
  normalized: NormalizedLicenseStatus;
  isCurrent: boolean | null;
} {
  const expired = hasUtcExpirationPassed(row.expirationDate, evaluatedAt);
  if (expired === null) return { normalized: "unknown", isCurrent: null };
  return expired ? { normalized: "expired", isCurrent: false } : { normalized: "active", isCurrent: true };
}

export function mapOregonCcbTradeCategories(row: OregonCcbRow): TradeCategory[] {
  const joined = [row.licenseType, row.endorsementText].filter(Boolean).join(" ").toLowerCase();
  const categories = new Set<TradeCategory>();

  if (joined.includes("residential")) {
    categories.add("residential_contracting");
  }

  if (joined.includes("commercial")) {
    categories.add("commercial_contracting");
  }

  if (joined.includes("general")) {
    categories.add("general_contracting");
  }

  if (joined.includes("home improvement")) {
    categories.add("home_improvement");
  }

  return categories.size > 0 ? [...categories] : ["unknown"];
}

export function buildOregonCcbWarnings(row: OregonCcbRow): AdapterWarning[] {
  const warnings: AdapterWarning[] = [];

  if (!row.licenseNumber) {
    warnings.push({
      code: "missing_license_number",
      message: "Oregon CCB row is missing a license number.",
      recordFingerprint: row.fingerprint,
    });
  }

  if (mapOregonCcbTradeCategories(row).includes("unknown")) {
    warnings.push({
      code: "unknown_license_type",
      message: `Oregon CCB license type is not categorized yet: ${row.licenseType || "(blank)"}.`,
      recordFingerprint: row.fingerprint,
    });
  }

  if (!row.expirationDate) {
    warnings.push({
      code: "missing_or_unparsed_expiration_date",
      message: "Oregon CCB row is missing a parseable expiration date.",
      recordFingerprint: row.fingerprint,
    });
  }

  return warnings;
}
