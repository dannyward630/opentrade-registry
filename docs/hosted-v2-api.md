# Hosted V2 Record API

The v2 record API is an optional self-hosted service. Local CLI and package workflows do not depend on it.

The generated [OpenAPI 3.1 document](openapi-v2.json) is checked for drift during `corepack pnpm verify`. Runtime Zod schemas remain the source of truth.

## Endpoints

- `GET /health`: private deployment health probe.
- `GET /api/v2/sources`: source metadata and board access paths.
- `GET /api/v2/licenses/search`: exact license or business-name search with state, source, status, trade, cursor, and bounded limit filters.
- `GET /api/v2/licenses/:id` returns the public projection of one publication-approved canonical record.
- `POST /api/v2/verifications`: indexed verification, queued permitted lookup, official manual handoff, or structured unavailable result.
- `GET /api/v2/verifications/:jobId` returns the asynchronous verification-job ID and state.
- `GET /api/v2/developer/keys`: list API-key metadata for the authenticated developer.
- `POST /api/v2/developer/keys`: create a key and disclose its raw value once.
- `DELETE /api/v2/developer/keys/:id`: revoke a key owned by the authenticated developer.

Search requires a `license` or `business` value. `limit` defaults to 25 and cannot exceed 100. Postgres queries are parameterized, use keyset pagination across currently approved sources, and return only records whose publication review disposition is `allowed`.

## Public Record Fields

Search, record detail, and indexed verification use the same projection. The stored summary and the canonical record must both allow publication. The canonical source and the current registered source must each have an `allowed` redistribution decision. The public source URL and coverage caveats come from the registered source metadata. The private canonical schema still preserves original provenance.

The public `canonicalRecord` can omit fields present in private storage. Personnel, unstructured compliance details, import run IDs, review notes, per-record caveats, and embedded address raw data stay private. For `business_only` records, business addresses, email, and phone require their corresponding personal-data flag to be explicitly false. Other sensitivity levels omit contact details and licensee names from the public record.

Reviewers may list additional private fields in `sensitivity.redactedFields` using case-sensitive dot paths from the canonical root, such as `identity.licenseeName` or `contact.addresses.line1`. Paths through arrays apply to every element. The API removes those fields from the projection and removes corresponding optional values from the outer summary. Unrecognized paths and redactions of required summary fields withhold the record. This includes a redacted raw fingerprint that also serves as the record version. A record-specific source URL or contact website requires `business_only` sensitivity, three explicitly false personal-data flags, and an empty redaction list. Opaque `raw` data also requires separate `allowed` approval.

Verification-job polling returns the job ID and status. Worker result payloads are internal.

## Developer Authentication

Developer identity comes from a Supabase access token in `Authorization: Bearer <token>`. The service verifies the token claims server-side using `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`; it does not accept an unverified user ID and does not require a service-role key. A client can obtain the access token through the Supabase magic-link flow.

OpenTrade developer keys are separate credentials. Only their prefix and SHA-256 hash are stored. The raw key appears only in the successful create response and can be sent in `X-API-Key`. Revocation is immediate.

Search, record detail, verification submission, and verification-job polling share a budget. Each request uses one unit before record access or job enqueue. Developer keys use their atomic Postgres daily quota. Anonymous callers share the configured fixed-window budget per trusted client address. The existing `ANONYMOUS_SEARCH_LIMIT` and `ANONYMOUS_SEARCH_WINDOW_MS` settings cover all four routes. Responses from these routes are not stored in shared caches. Source-list metadata has a separate cache policy.

A public-only deployment may omit both Supabase variables. Record reads remain available within the anonymous budget and key-management routes return `401`.

Anonymous rate-limit identity comes from the Node server's accepted socket, not caller-provided forwarding headers. Any future trusted-proxy integration must overwrite, validate, and test its client-address signal at the ingress boundary before the API uses it.

## Verification Semantics

- `indexed_match`: a current indexed record matched.
- `ambiguous`: more than one current indexed record matched.
- `pending`: a permitted browser lookup job was queued.
- `manual_required`: the user must complete the official lookup.
- `not_found` means no public indexed match appeared for the requested source.
- `source_unavailable` means the source is blocked or deprecated, or the bounded index lookup could not determine whether the public records contain a match or an ambiguity.

`not_found` never means that a person or business is unlicensed. Responses retain source URLs, observation time, source snapshot/version identifiers, caveats, and coverage context.

## Deployment Boundary

The service connects to Postgres through a bounded pool and runs on the internal Compose network. Its local port binds to `127.0.0.1`. A future Cloudflare Tunnel route may expose only this HTTP service; Postgres and MinIO must remain private.

Request bodies are capped at 64 KiB, unexpected errors are sanitized, CORS is allowlisted, and responses send `nosniff` plus explicit cache policy. API-key failures return `401`, quota and anonymous-rate failures return `429`, and raw credentials are never logged or returned by list endpoints.
