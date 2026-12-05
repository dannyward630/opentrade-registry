import { hasUtcExpirationPassed, type AdapterWarning, type NormalizedLicenseStatus, type TradeCategory } from "@opentrade-registry/core";
import { FL_DBPR_ELECTRICAL_CONTRACTOR_OCCUPATIONS, getDbprOccupationLabel, PRIMARY_STATUS_LABELS, SECONDARY_STATUS_LABELS } from "./constants.js";
import type { DbprConstructionRow } from "./map.js";

export const FL_DBPR_NORMALIZER_VERSION = "fl-dbpr-normalizer/2" as const;
export const DBPR_UNINDEXABLE_CONSTRUCTION_BUSINESS = "unindexable_dbpr_construction_business";

const electricalOccupations = new Set<string>(FL_DBPR_ELECTRICAL_CONTRACTOR_OCCUPATIONS);

const dbprDateFields = [
  ["originalLicensureDate", "original licensure"],
  ["effectiveDate", "effective"],
  ["expirationDate", "expiration"],
] as const;

/** Supply evaluatedAt to reproduce an earlier interpretation of the same agency values. */
export function normalizeDbprStatus(input: {
  primaryStatusCode: string | null;
  secondaryStatusCode: string | null;
  expirationDate?: string | null;
  evaluatedAt?: string;
}): { normalized: NormalizedLicenseStatus; isCurrent: boolean | null } {
  if (input.primaryStatusCode === "S") {
    return { normalized: "suspended", isCurrent: false };
  }

  if (input.primaryStatusCode === "P") {
    return { normalized: "probation", isCurrent: true };
  }

  if (input.primaryStatusCode === "C" && input.secondaryStatusCode === "I") {
    return { normalized: "inactive", isCurrent: false };
  }

  if (input.primaryStatusCode === "C" && hasUtcExpirationPassed(
    input.expirationDate,
    input.evaluatedAt ?? new Date().toISOString(),
  )) {
    return { normalized: "expired", isCurrent: false };
  }

  if (input.primaryStatusCode === "C" && input.secondaryStatusCode === "A") {
    return { normalized: "active", isCurrent: true };
  }

  return { normalized: "unknown", isCurrent: null };
}

export function mapOccupationToTradeCategory(occupationCode: string | null): TradeCategory {
  if (occupationCode && electricalOccupations.has(occupationCode)) return "electrical";

  switch (occupationCode) {
    case "CJC":
      return "asbestos";
    case "CGC":
    case "RG":
      return "general_contracting";
    case "CBC":
    case "RB":
      return "commercial_contracting";
    case "CRC":
    case "RR":
      return "residential_contracting";
    case "CCC":
    case "RC":
      return "roofing";
    case "CAC":
    case "RA":
      return "hvac";
    case "CFC":
    case "RF":
      return "plumbing";
    case "CMC":
    case "RM":
      return "mechanical";
    case "CVC":
    case "RV":
      return "solar";
    case "CPC":
    case "RP":
      return "pool_spa";
    case "CUC":
    case "RU":
      return "underground_utility";
    case "CSC":
    case "RS":
      return "sheet_metal";
    case "SCC":
    case "RX":
      return "other";
    default:
      return "unknown";
  }
}

export function buildDbprRecordWarnings(row: DbprConstructionRow): AdapterWarning[] {
  const warnings: AdapterWarning[] = [];

  if (!row.licenseNumber && !row.alternateLicenseNumber) {
    const unindexableBusiness = row.boardNumber === "06" && row.occupationCode === "QB" && !row.raw.expirationDate.trim();
    warnings.push({
      code: unindexableBusiness ? DBPR_UNINDEXABLE_CONSTRUCTION_BUSINESS : "missing_dbpr_license_identifier",
      message: unindexableBusiness
        ? "The DBPR construction business-information row has no license identifiers or expiration date."
        : "Neither DBPR license identifier is populated.",
      recordFingerprint: row.fingerprint,
    });
  }

  if (!getDbprOccupationLabel(row.boardNumber, row.occupationCode)) {
    warnings.push({
      code: "unknown_occupation_code",
      message: `Unknown Florida DBPR occupation code: ${row.occupationCode || "(blank)"}.`,
      recordFingerprint: row.fingerprint,
    });
  }

  if (row.primaryStatusCode && !PRIMARY_STATUS_LABELS[row.primaryStatusCode]) {
    warnings.push({
      code: "unknown_primary_status_code",
      message: `Unknown Florida DBPR primary status code: ${row.primaryStatusCode}.`,
      recordFingerprint: row.fingerprint,
    });
  }

  if (row.secondaryStatusCode && !SECONDARY_STATUS_LABELS[row.secondaryStatusCode]) {
    warnings.push({
      code: "unknown_secondary_status_code",
      message: `Unknown Florida DBPR secondary status code: ${row.secondaryStatusCode}.`,
      recordFingerprint: row.fingerprint,
    });
  }

  for (const [column, label] of dbprDateFields) {
    if (row[column] === null && row.raw[column].trim()) {
      warnings.push({
        code: "invalid_dbpr_date",
        message: `Florida DBPR ${label} date is invalid.`,
        recordFingerprint: row.fingerprint,
      });
    }
  }

  return warnings;
}
