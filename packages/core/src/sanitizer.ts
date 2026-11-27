/**
 * Strips Facebook session cookies, CSRF tokens, and bearer authorization secrets
 * from diagnostic log strings before storage or display.
 */
export function scrubSensitiveText(input: string): string {
  if (!input) return "";

  return input
    .replace(/\b(c_user|xs|fr|datr|sb|fb_dtsg|lsd)=([^&\s;"']+)/gi, "$1=[REDACTED]")
    .replace(
      /("(?:cookie|cookies|authorization|fb_dtsg|lsd|xs|c_user)"\s*:\s*")([^"]*)(")/gi,
      "$1[REDACTED]$3"
    )
    .replace(/\b(cookie\s*[:=]\s*["']?)([^"'\r\n]+)(["']?)/gi, "$1[REDACTED]$3")
    .replace(/\b(Authorization\s*:\s*Bearer\s+)([^\s,"']+)/gi, "$1[REDACTED]")
    .replace(/\b(Bearer\s+)([A-Za-z0-9._-]{8,})/g, "$1[REDACTED]");
}
