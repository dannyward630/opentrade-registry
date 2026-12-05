import type { SourceRegistryEntry } from "@opentrade-registry/core";

export const FL_DBPR_CONSTRUCTION_SOURCE_ID = "us.fl.dbpr.construction";
export const FL_DBPR_CONSTRUCTION_PARSER_VERSION = "fl-dbpr-construction-csv/1";
// Board 06 credential occupations documented in DBPR's cross-agency code table.
export const FL_DBPR_CONSTRUCTION_CONTRACTOR_OCCUPATIONS = [
  "CAC", "CBC", "CCC", "CFC", "CGC", "CMC", "CPC", "CRC", "CSC", "CUC", "CVC", "SCC", "PCC",
  "RA", "RB", "RC", "RF", "RG", "RL", "RM", "RP", "RQ", "RR", "RS", "RU", "RX", "RV",
] as const;
export const FL_DBPR_ELECTRICAL_SOURCE_ID = "us.fl.dbpr.electrical_contractors";
export const FL_DBPR_ELECTRICAL_PARSER_VERSION = "fl-dbpr-electrical-csv/1";
// Board 08 contractor credentials in DBPR's cross-agency code table.
const electricalContractorOccupationLabels = {
  EC: "Electrical Contractor",
  EF: "Certified Alarm System Contractor I",
  EG: "Certified Alarm System Contractor II",
  ES: "Certified Specialty Contractor",
  ER: "Registered Electrical Contractor",
  EY: "Registered Alarm System Contractor I",
  EZ: "Registered Alarm System Contractor II",
  ET: "Registered Specialty Contractor",
  EH: "Registered Alarm System Contractor EH",
  EI: "Registered Alarm System Contractor EI",
  EJ: "Registered Residential Alarm System Contractor",
} as const;
export const FL_DBPR_ELECTRICAL_CONTRACTOR_OCCUPATIONS = Object.keys(electricalContractorOccupationLabels) as readonly (
  keyof typeof electricalContractorOccupationLabels
)[];
export const FL_DBPR_ASBESTOS_SOURCE_ID = "us.fl.dbpr.asbestos_contractors";

export const FL_DBPR_CONSTRUCTION_SOURCE_URL =
  "https://www2.myfloridalicense.com/sto/file_download/extracts/CONSTRUCTIONLICENSE_1.csv";
export const FL_DBPR_ELECTRICAL_SOURCE_URL =
  "https://www2.myfloridalicense.com/sto/file_download/extracts/lic08el.csv";
export const FL_DBPR_ASBESTOS_SOURCE_URL =
  "https://www2.myfloridalicense.com/sto/file_download/extracts/lic59asb.csv";

export const FL_DBPR_SOURCE_ENTRY: SourceRegistryEntry = {
  id: FL_DBPR_CONSTRUCTION_SOURCE_ID,
  name: "Florida DBPR Construction Industry Licenses",
  jurisdiction: {
    country: "US",
    state: "FL",
  },
  agency: {
    name: "Florida Department of Business and Professional Regulation",
    url: "https://www2.myfloridalicense.com/",
  },
  sourceType: "bulk_csv",
  sourceUrl: FL_DBPR_CONSTRUCTION_SOURCE_URL,
  documentationUrl: "https://www2.myfloridalicense.com/construction-industry/public-records/",
  dataDictionaryUrl: "https://www2.myfloridalicense.com/about-us/understanding-dbpr-codes/",
  termsUrl: "https://www2.myfloridalicense.com/privacy-statement/",
  updateFrequency: "DBPR refreshes public-record download data weekly. System maintenance can delay updates.",
  tradeCoverage: ["construction"],
  licenseTypesIncluded: ["Active, inactive, and voluntarily inactive construction licensees in the DBPR bulk extract."],
  knownExclusions: [
    "DBPR excludes null-and-void, delinquent, and involuntarily inactive records from the construction licensee download.",
    "This source entry is limited to DBPR construction-industry records and does not represent every Florida trade, local license, complaint, or discipline source.",
  ],
  hasBulkDownload: true,
  hasLiveLookup: true,
  requiresJavaScript: "unknown",
  requiresCaptcha: "unknown",
  requiresAccount: false,
  rateLimitNotes: "Use the official bulk file responsibly. CLI URL sync and URL verification are opt-in and require --allow-network.",
  redistributionStatus: "unknown",
  publicRecordsNotes: "Official public-record source for Florida DBPR construction-industry data. Absence from this source is not proof that a license does not exist elsewhere.",
  adapterStatus: "implemented",
  sourceDiscoveryStatus: "researched",
  adapterMaturity: "network_opt_in",
  adapterQualityLevel: 4,
  coverageScope: "state_agency_partial",
  adapterPackage: "@opentrade-registry/adapter-fl-dbpr",
  testFixturePath: "packages/adapter-fl-dbpr/fixtures/construction-license-sample.csv",
  officialLookupUrl: "https://www.myfloridalicense.com/wl11.asp",
  officialBulkDownloadNotes: "The adapter reads local CSV files that match the official DBPR construction-license extract shape. The CLI also supports explicit opt-in URL sync and verification with fetched-time and remote metadata capture.",
  researchNotes: "Florida has multiple state and local licensing sources. This entry covers DBPR construction-industry records only.",
  verificationReviewedAt: "2026-12-05T06:54:00.000Z",
  verificationCaveats: [
    "Verification is limited to the checked DBPR construction source file or opt-in URL snapshot.",
    "No matching record means no match in this source at the checked time; it is not proof that a license or authorization does not exist elsewhere.",
    "Status normalization is based on DBPR primary and secondary status codes preserved in the raw record.",
    "The roster checks license identifiers. DBPR construction business-information rows can appear without either license identifier.",
  ],
  verificationNotes: "CLI verification returns matched, not_found, ambiguous, or missing_required_input without making licensing accusations.",
  lastVerifiedAt: "2026-12-05T07:28:00.000Z",
  schemaVersion: "1.0",
  sourceResearchOutcome: "network_opt_in",
  researchReviewedAt: "2026-12-05T06:54:00.000Z",
  nextReviewAt: "2027-06-05T00:00:00.000Z",
  researchEvidence: [
    {
      "url": "https://www.myfloridalicense.com/wl11.asp",
      "checkedAt": "2026-06-27T00:00:00.000Z",
      "note": "Official bulk source and opt-in network path reviewed."
    },
    {
      "url": "https://www2.myfloridalicense.com/construction-industry/public-records/",
      "checkedAt": "2026-12-05T06:54:00.000Z",
      "note": "DBPR lists the included and excluded licensee statuses and the construction file layout."
    },
    {
      "url": "https://www2.myfloridalicense.com/public-records-read-medisclaimer/",
      "checkedAt": "2026-12-05T06:54:00.000Z",
      "note": "DBPR documents weekly refreshes, possible maintenance delays, and use of the posted date to judge freshness."
    },
    {
      "url": "https://www2.myfloridalicense.com/about-us/understanding-dbpr-codes/",
      "checkedAt": "2026-12-05T07:16:00.000Z",
      "note": "DBPR identifies board 06 and lists construction business information, financial responsible officers, course providers, and courses as distinct occupation codes."
    }
  ],
  maintainerNotes: "Use source URL, fetched time, caveats, raw record, and fingerprint in downstream exports.",
};

export const FL_DBPR_ELECTRICAL_SOURCE_ENTRY: SourceRegistryEntry = {
  ...FL_DBPR_SOURCE_ENTRY,
  id: FL_DBPR_ELECTRICAL_SOURCE_ID,
  name: "Florida DBPR Electrical Contractor Licenses",
  sourceUrl: FL_DBPR_ELECTRICAL_SOURCE_URL,
  documentationUrl: "https://www2.myfloridalicense.com/electrical-contractors/public-records/",
  verificationReviewedAt: "2026-12-05T07:27:00.000Z",
  lastVerifiedAt: "2026-12-05T07:27:00.000Z",
  researchReviewedAt: "2026-12-05T07:27:00.000Z",
  nextReviewAt: "2027-06-05T00:00:00.000Z",
  updateFrequency: "DBPR refreshes public-record download data weekly. System maintenance can delay updates.",
  tradeCoverage: ["electrical"],
  licenseTypesIncluded: ["Active, inactive, and voluntarily inactive electrical, alarm system, and specialty contractor licensees in the DBPR board 08 bulk extract."],
  knownExclusions: [
    "DBPR excludes null-and-void, delinquent, and involuntarily inactive records from the electrical licensee download.",
    "This source does not represent local permits, local registrations outside DBPR coverage, complaints, or discipline history.",
  ],
  publicRecordsNotes: "Official public-record source for Florida DBPR electrical contractor data. Absence from this source is not proof that a license or local authorization does not exist.",
  testFixturePath: "packages/adapter-fl-dbpr/fixtures/electrical-license-sample.csv",
  officialBulkDownloadNotes: "DBPR publishes a weekly quote/comma-delimited board 08 licensee file with a posted date. Network access requires explicit opt-in.",
  researchNotes: "The adapter shares the DBPR public-record layout while preserving board 08 provenance. See the DBPR code dictionary for electrical, alarm system, and specialty occupations.",
  verificationCaveats: [
    "Verification is limited to the checked DBPR electrical source file or opt-in URL snapshot.",
    "DBPR excludes null-and-void, delinquent, and involuntarily inactive records from the electrical licensee download.",
    "No matching record is not proof that an electrical license or local authorization does not exist.",
    "The contractor roster excludes qualified business organizations, course providers, and training courses.",
  ],
  researchEvidence: [
    {
      url: "https://www2.myfloridalicense.com/electrical-contractors/public-records/",
      checkedAt: "2026-12-05T07:27:00.000Z",
      note: "DBPR lists the electrical licensee layout and included and excluded statuses."
    },
    {
      url: "https://www2.myfloridalicense.com/public-records-read-medisclaimer/",
      checkedAt: "2026-12-05T07:27:00.000Z",
      note: "DBPR documents weekly refreshes, possible maintenance delays, and use of the posted date for freshness."
    },
    {
      url: "https://www2.myfloridalicense.com/about-us/understanding-dbpr-codes/",
      checkedAt: "2026-12-05T07:27:00.000Z",
      note: "DBPR lists board 08 electrical, alarm system, and specialty contractor occupations separately from business and training categories."
    },
    {
      url: "https://www2.myfloridalicense.com/sto/file_download/stats/lic08el.html",
      checkedAt: "2026-12-05T07:27:00.000Z",
      note: "DBPR listed its December 4, 2026 electrical licensee file. One opt-in download matched the posted size and documented board and layout; only aggregate observations were retained."
    },
  ],
};

export const FL_DBPR_ASBESTOS_SOURCE_ENTRY: SourceRegistryEntry = {
  ...FL_DBPR_SOURCE_ENTRY,
  id: FL_DBPR_ASBESTOS_SOURCE_ID,
  name: "Florida DBPR Asbestos Contractor Licenses",
  sourceUrl: FL_DBPR_ASBESTOS_SOURCE_URL,
  documentationUrl: "https://www2.myfloridalicense.com/asbestos-contractors-and-consultants/public-records/",
  lastVerifiedAt: "2026-06-27T00:00:00.000Z",
  verificationReviewedAt: "2026-06-22T00:00:00.000Z",
  researchReviewedAt: "2026-06-27T00:00:00.000Z",
  nextReviewAt: "2026-12-27T00:00:00.000Z",
  updateFrequency: "DBPR states that public-record download data is refreshed weekly, subject to maintenance delays.",
  tradeCoverage: ["asbestos"],
  licenseTypesIncluded: ["asbestos contractor licenses in the DBPR board 59 public-records extract"],
  knownExclusions: [
    "The download excludes null-and-void, delinquent, and involuntarily inactive records.",
    "The source also contains asbestos consultant and business categories; OpenTrade maps only clearly identified occupation codes and preserves all raw fields.",
  ],
  publicRecordsNotes: "Official public-record source for Florida DBPR asbestos contractor and consultant data. Absence from this source is not proof that a credential or authorization does not exist.",
  testFixturePath: "packages/adapter-fl-dbpr/fixtures/asbestos-license-sample.csv",
  officialBulkDownloadNotes: "DBPR publishes a weekly quote/comma-delimited board 59 licensee file. Network access remains explicit and opt-in.",
  researchNotes: "The adapter shares the documented DBPR public-record layout while preserving the asbestos board as a distinct source.",
  verificationCaveats: [
    "Verification is limited to the checked DBPR asbestos source file or opt-in URL snapshot.",
    "The download excludes null-and-void, delinquent, and involuntarily inactive records.",
    "No matching record is not proof that an asbestos credential or authorization does not exist.",
  ],
  researchEvidence: [{
    url: "https://www2.myfloridalicense.com/asbestos-contractors-and-consultants/public-records/",
    checkedAt: "2026-07-01T05:35:00.000Z",
    note: "Official DBPR page documents the board 59 bulk file, layout, included statuses, and exclusions.",
  }],
};

export const PRIMARY_STATUS_LABELS: Record<string, string> = {
  C: "Current",
  P: "Probation",
  S: "Suspended",
};

export const SECONDARY_STATUS_LABELS: Record<string, string> = {
  A: "Active",
  I: "Inactive",
};

export const OCCUPATION_LABELS: Record<string, string> = {
  CJC: "Asbestos Contractor",
  ...electricalContractorOccupationLabels,
  CAC: "Certified Air Conditioning Contractor",
  CBC: "Certified Building Contractor",
  CCC: "Certified Roofing Contractor",
  CFC: "Certified Plumbing Contractor",
  CGC: "Certified General Contractor",
  CMC: "Certified Mechanical Contractor",
  CPC: "Certified Pool/Spa Contractor",
  CRC: "Certified Residential Contractor",
  CSC: "Certified Sheet Metal Contractor",
  CUC: "Certified Utility & Excavation Contractor",
  PCC: "Certified Pollutant Storage Contractor",
  RL: "Registered Tank Lining Applicator",
  RQ: "Registered Precision Tank Tester",
  QB: "Construction Business Information",
  FRO: "Financial Responsible Officer",
  PVDR: "Course Provider",
  CRS1: "CILB Course",
  CVC: "Certified Solar Contractor",
  RA: "Registered Air Conditioning Contractor",
  RB: "Registered Building Contractor",
  RC: "Registered Roofing Contractor",
  RF: "Registered Plumbing Contractor",
  RG: "Registered General Contractor",
  RM: "Registered Mechanical Contractor",
  RP: "Registered Pool/Spa Contractor",
  RR: "Registered Residential Contractor",
  RS: "Registered Sheet Metal Contractor",
  RU: "Registered Underground Utility Excavator",
  RV: "Registered Solar Contractor",
  SCC: "Certified Specialty Contractor",
  RX: "Registered Specialty Contractor",
};

const electricalSupportingOccupationLabels: Readonly<Record<string, string>> = {
  QC: "Qualified Business Organization",
  CRS1: "Fire Alarm System Agent Course",
  CRS2: "Alarm System Agent Course",
  CRS3: "Continuing Education Course",
};

export function getDbprOccupationLabel(boardNumber: string, occupationCode: string): string | null {
  const boardLabel = boardNumber === "08" ? electricalSupportingOccupationLabels[occupationCode] : undefined;
  return boardLabel ?? OCCUPATION_LABELS[occupationCode] ?? null;
}

export const CLASS_LABELS: Record<string, string> = {
  "CAC:A": "Class A",
  "CAC:B": "Class B",
  "CAC:C": "Air Conditioning Service",
  "RA:A": "Class A",
  "RA:B": "Class B",
  "RA:C": "Air Conditioning Service",
  "CPC:A": "Commercial Pool/Spa Contractor",
  "CPC:B": "Residential Pool/Spa Contractor",
  "CPC:C": "Pool/Spa Contractor Service",
  "RP:A": "Commercial Pool/Spa Contractor",
  "RP:B": "Residential Pool/Spa Contractor",
  "RP:C": "Pool/Spa Contractor Service",
};
