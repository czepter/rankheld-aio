import type { LocationQuery, LocationQueryRaw } from "vue-router";

const sensitiveQueryKeys = new Set([
  "password",
  "pass",
  "currentPassword",
  "newPassword",
  "confirmPassword",
  "token_password",
  "email",
  "phone",
]);

export function stripSensitiveAuthQuery(
  query: LocationQuery,
): LocationQueryRaw | null {
  const hasSensitive = Object.keys(query).some((key) =>
    sensitiveQueryKeys.has(key),
  );
  if (!hasSensitive) return null;

  const sanitized: LocationQueryRaw = {};
  for (const [key, value] of Object.entries(query)) {
    if (!sensitiveQueryKeys.has(key)) {
      sanitized[key] = value;
    }
  }

  return Object.keys(sanitized).length > 0 ? sanitized : null;
}
