import {
  canonicalTradeLicenseRecordV2Schema,
  type RecordApiStoredLicenseRecordV2,
} from "@opentrade-registry/core";
import type { PublicSourceMetadata, StoredLicenseRecord } from "./index.js";

// These canonical fields also supply required fields of the public response.
const requiredFields = [
  "id", "sourceId", "sourceSnapshotId", "recordVersion", "observedAt",
  "jurisdiction.state", "license.licenseNumber", "license.licenseNumberNormalized",
  "status.normalized", "source.sourceUrl", "publication.disposition", "sensitivity.level",
];

export function projectPublicRecord(record: StoredLicenseRecord, registeredSource: PublicSourceMetadata): RecordApiStoredLicenseRecordV2 | null {
  if (record.publicationDisposition !== "allowed" || registeredSource.redistributionStatus !== "allowed") return null;
  const parsed = canonicalTradeLicenseRecordV2Schema.safeParse(record.canonicalRecord);
  if (!parsed.success) return null;
  const canonical = parsed.data;
  const { contact, identity, publication, sensitivity, source, raw } = canonical;
  if (canonical.sourceId !== record.sourceId) return null;
  if (publication.disposition !== "allowed" || source.redistributionStatus !== "allowed") return null;
  if (sensitivity.level !== record.sensitivityLevel) return null;

  const { redactedFields = [], ...sensitivityFlags } = sensitivity;
  for (const path of redactedFields) {
    if (!isCanonicalField(canonicalTradeLicenseRecordV2Schema, path.split("."))) return null;
    if (requiredFields.some((field) => field === path || field.startsWith(path + "."))) return null;
    if ((path === "raw" || path === "raw.fingerprint") &&
      (canonical.recordVersion === raw.fingerprint || record.recordVersion === raw.fingerprint)) return null;
  }

  const businessOnly = sensitivity.level === "business_only";
  const clearedForOpaqueFields = businessOnly && sensitivity.containsHomeAddress === false &&
    sensitivity.containsPersonalEmail === false && sensitivity.containsPersonalPhone === false && redactedFields.length === 0;
  const publicIdentity = {
    businessName: identity.businessName,
    ...(businessOnly ? { dbaName: identity.dbaName, licenseeName: identity.licenseeName } : {}),
  };
  const publicSource = {
    sourceUrl: registeredSource.sourceUrl,
    sourceRecordUrl: clearedForOpaqueFields ? source.sourceRecordUrl : undefined,
    sourceType: source.sourceType,
    fetchedAt: source.fetchedAt,
    sourceLastModifiedAt: source.sourceLastModifiedAt,
    redistributionStatus: source.redistributionStatus,
    caveats: registeredSource.verificationCaveats,
  };
  const publicContact = businessOnly ? {
    addresses: sensitivity.containsHomeAddress === false
      ? contact.addresses?.filter((address) => address.type === "business").map(({ raw: _raw, ...address }) => address)
      : undefined,
    email: sensitivity.containsPersonalEmail === false ? contact.email : undefined,
    phone: sensitivity.containsPersonalPhone === false ? contact.phone : undefined,
    website: clearedForOpaqueFields ? contact.website : undefined,
  } : {};
  // An opaque source row could reproduce every redacted field. Publish it only
  // when it has its own approval and the review identifies no sensitive fields.
  const rawAllowed = publication.rawRecordDisposition === "allowed" && clearedForOpaqueFields;
  const canonicalRecord = {
    schemaVersion: canonical.schemaVersion,
    id: canonical.id,
    sourceId: canonical.sourceId,
    sourceSnapshotId: canonical.sourceSnapshotId,
    recordVersion: canonical.recordVersion,
    observedAt: canonical.observedAt,
    jurisdiction: canonical.jurisdiction,
    agency: canonical.agency,
    license: canonical.license,
    status: canonical.status,
    dates: canonical.dates,
    identity: publicIdentity,
    source: publicSource,
    contact: publicContact,
    publication: {
      disposition: publication.disposition,
      rawRecordDisposition: publication.rawRecordDisposition,
      reviewedAt: publication.reviewedAt,
    },
    sensitivity: sensitivityFlags,
    ...(rawAllowed ? { raw } : {}),
  };
  for (const path of redactedFields) omitPath(canonicalRecord, path.split("."));

  return {
    id: record.id,
    sourceId: record.sourceId,
    sourceSnapshotId: record.sourceSnapshotId,
    recordVersion: record.recordVersion,
    jurisdictionState: record.jurisdictionState,
    licenseNumber: record.licenseNumber,
    licenseNumberNormalized: record.licenseNumberNormalized,
    businessName: canonicalRecord.identity?.businessName ?? null,
    licenseeName: canonicalRecord.identity?.licenseeName ?? null,
    normalizedStatus: record.normalizedStatus,
    tradeCategories: canonicalRecord.license.tradeCategories ?? [],
    observedAt: record.observedAt,
    publicationDisposition: "allowed",
    sensitivityLevel: sensitivity.level,
    sourceUrl: canonicalRecord.source.sourceUrl,
    caveats: canonicalRecord.source.caveats ?? [],
    canonicalRecord,
  };
}

function isCanonicalField(schema: unknown, path: string[]): boolean {
  if (path.length === 0) return true;
  if (!schema || typeof schema !== "object") return false;
  if ("unwrap" in schema && typeof schema.unwrap === "function") return isCanonicalField(schema.unwrap(), path);
  if ("element" in schema) return isCanonicalField(schema.element, path);
  if (!("shape" in schema) || !schema.shape || typeof schema.shape !== "object") return false;
  const [field, ...rest] = path;
  return !!field && Object.hasOwn(schema.shape, field) &&
    isCanonicalField((schema.shape as Record<string, unknown>)[field], rest);
}

function omitPath(value: unknown, path: string[]): void {
  if (Array.isArray(value)) {
    for (const item of value) omitPath(item, path);
    return;
  }
  const [field, ...rest] = path;
  if (!field || !value || typeof value !== "object" || !Object.hasOwn(value, field)) return;
  const object = value as Record<string, unknown>;
  if (rest.length === 0) delete object[field];
  else omitPath(object[field], rest);
}
