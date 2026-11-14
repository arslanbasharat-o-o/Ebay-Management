/**
 * Regex identifying sensitive key names that must be redacted
 */
const SENSITIVE_KEY_REGEX =
  /(password|passwd|secret|token|totp|mfa|cookie|authorization|bearer|apiKey|api_key|access_token|refresh_token|sessionToken|session_version|privateKey|private_key|creditCard|credit_card|cvv|backup_code|backupCode)/i;

/**
 * Regex matching JWT tokens (3 base64url strings joined by periods)
 */
const JWT_REGEX = /^[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}$/;

/**
 * Regex matching Bearer authentication headers
 */
const BEARER_REGEX = /^Bearer\s+[A-Za-z0-9._~+/-]+=*$/i;

/**
 * Recursively sanitizes any payload, stripping passwords, tokens, cookies, TOTP secrets,
 * and API keys before logging to audit trail or persistent logs.
 * Includes circular reference protection via WeakSet.
 */
export function redactSensitiveData(obj: unknown, seen = new WeakSet<object>()): unknown {
  if (obj === null || obj === undefined) {
    return obj;
  }

  // Handle strings
  if (typeof obj === "string") {
    const trimmed = obj.trim();
    if (BEARER_REGEX.test(trimmed)) {
      return "[REDACTED_BEARER_TOKEN]";
    }
    if (JWT_REGEX.test(trimmed)) {
      return "[REDACTED_JWT_TOKEN]";
    }
    return obj;
  }

  // Handle numbers, booleans, symbols, functions
  if (typeof obj !== "object") {
    return obj;
  }

  // Handle Date instances
  if (obj instanceof Date) {
    return new Date(obj.getTime());
  }

  // Circular reference detection
  if (seen.has(obj)) {
    return "[CIRCULAR_REFERENCE]";
  }
  seen.add(obj);

  // Handle Arrays
  if (Array.isArray(obj)) {
    return obj.map((item) => redactSensitiveData(item, seen));
  }

  // Handle Plain Objects
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
    if (SENSITIVE_KEY_REGEX.test(key)) {
      sanitized[key] = "[REDACTED]";
    } else {
      sanitized[key] = redactSensitiveData(value, seen);
    }
  }

  return sanitized;
}
