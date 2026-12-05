const millisecondsPerDay = 86_400_000;

/**
 * Compare UTC calendar days so a date-only expiration remains valid throughout
 * its stated day. Returns null when either date is missing or invalid.
 */
export function hasUtcExpirationPassed(
  expirationDate: string | null | undefined,
  evaluatedAt: string | null,
): boolean | null {
  if (!expirationDate || !evaluatedAt) return null;
  const expires = Date.parse(expirationDate);
  const evaluated = Date.parse(evaluatedAt);
  if (!Number.isFinite(expires) || !Number.isFinite(evaluated)) return null;
  return Math.floor(expires / millisecondsPerDay) < Math.floor(evaluated / millisecondsPerDay);
}
