const TRACKING_PARAMS = new Set([
    "fbclid",
    "mibextid",
    "ref",
    "fref",
    "__tn__",
    "__cft__[0]",
    "paipv",
    "eav",
    "notif_id",
    "notif_t",
]);
const RESERVED_ROOT_SEGMENTS = new Set([
    "profile.php",
    "groups",
    "events",
    "watch",
    "marketplace",
    "search",
    "login",
    "login.php",
    "checkpoint",
    "help",
    "settings",
    "policies",
    "privacy",
    "hashtag",
    "photo",
    "photo.php",
    "photos",
    "videos",
    "reel",
    "reels",
    "stories",
    "pages",
    "people",
    "friends",
    "notifications",
    "messages",
    "share",
    "sharer",
    "ads",
]);
export function isFacebookHostname(hostname) {
    const lower = hostname.toLowerCase();
    return (lower === "facebook.com" ||
        lower.endsWith(".facebook.com") ||
        lower === "fb.com" ||
        lower.endsWith(".fb.com"));
}
export function isLocalhostHostname(hostname) {
    const lower = hostname.toLowerCase();
    return lower === "localhost" || lower === "127.0.0.1" || lower === "::1" || lower === "[::1]";
}
function stripTrackingParams(url) {
    for (const key of Array.from(url.searchParams.keys())) {
        if (TRACKING_PARAMS.has(key) || key.startsWith("__cft__")) {
            url.searchParams.delete(key);
        }
    }
}
function parseCandidateUrl(raw, allowLocalhost) {
    const trimmed = raw.trim();
    const hasScheme = /^https?:\/\//i.test(trimmed);
    const looksLikeFbHost = /^(?:[a-z0-9-]+\.)?(?:facebook|fb)\.com(?:\/|$|\?)/i.test(trimmed);
    if (!hasScheme && !looksLikeFbHost) {
        return null;
    }
    const parsed = new URL(hasScheme ? trimmed : `https://${trimmed}`);
    const allowed = isFacebookHostname(parsed.hostname) || (allowLocalhost && isLocalhostHostname(parsed.hostname));
    if (!allowed) {
        throw new Error(`Unsupported domain "${parsed.hostname}". Only Facebook URLs are supported.`);
    }
    return parsed;
}
/**
 * Canonicalizes a Facebook profile or page URL by normalizing hostnames to
 * `https://www.facebook.com` (preserving localhost test hosts) and stripping tracking parameters.
 */
export function canonicalizeProfileUrl(rawUrl, options = {}) {
    const parsed = parseCandidateUrl(rawUrl, Boolean(options.allowLocalhost));
    if (!parsed) {
        throw new Error(`Invalid Facebook URL: "${rawUrl}"`);
    }
    stripTrackingParams(parsed);
    const isLocal = isLocalhostHostname(parsed.hostname);
    const origin = isLocal ? `${parsed.protocol}//${parsed.host}` : "https://www.facebook.com";
    if (parsed.pathname.toLowerCase() === "/profile.php") {
        const id = parsed.searchParams.get("id");
        return id ? `${origin}/profile.php?id=${encodeURIComponent(id)}` : `${origin}/profile.php`;
    }
    let cleanPath = parsed.pathname.replace(/\/+$/, "");
    cleanPath = cleanPath.replace(/\/(followers|following)$/i, "");
    return cleanPath ? `${origin}${cleanPath}` : origin;
}
/**
 * Extracts a vanity username/handle from a canonical Facebook profile URL,
 * returning null for numeric `profile.php?id=...` or system paths.
 */
export function extractUsernameFromUrl(canonicalUrl) {
    try {
        const url = new URL(canonicalUrl);
        const segments = url.pathname.split("/").filter(Boolean);
        if (segments.length === 0)
            return null;
        const first = segments[0];
        if (RESERVED_ROOT_SEGMENTS.has(first.toLowerCase())) {
            return null;
        }
        return first;
    }
    catch {
        return null;
    }
}
/**
 * Extracts the best deterministic identifier (numeric ID or vanity slug) from a Facebook URL.
 */
export function extractProfileIdFromUrl(canonicalUrl) {
    try {
        const url = new URL(canonicalUrl);
        const idParam = url.searchParams.get("id");
        if (idParam)
            return idParam;
        const segments = url.pathname.split("/").filter(Boolean);
        if (segments.length === 0)
            return canonicalUrl;
        const first = segments[0].toLowerCase();
        if ((first === "pages" || first === "people") && segments.length >= 2) {
            const last = segments[segments.length - 1];
            return last;
        }
        return segments[0];
    }
    catch {
        return canonicalUrl;
    }
}
/**
 * Normalizes a full Facebook URL, @handle, bare username, numeric ID, or multi-word display name
 * into a deterministic extraction target URL.
 */
export function normalizeTargetInput(rawInput, followType, options = {}) {
    const trimmed = rawInput.trim();
    if (!trimmed) {
        throw new Error("Target URL or profile name cannot be empty.");
    }
    const parsedUrl = parseCandidateUrl(trimmed, Boolean(options.allowLocalhost));
    if (parsedUrl) {
        stripTrackingParams(parsedUrl);
        const isLocal = isLocalhostHostname(parsedUrl.hostname);
        const origin = isLocal ? `${parsedUrl.protocol}//${parsedUrl.host}` : "https://www.facebook.com";
        if (parsedUrl.pathname.toLowerCase() === "/profile.php") {
            const id = parsedUrl.searchParams.get("id");
            if (!id) {
                throw new Error(`profile.php URL is missing the "id" query parameter: "${rawInput}"`);
            }
            return {
                kind: "direct",
                sourceInput: trimmed,
                targetUrl: `${origin}/profile.php?id=${encodeURIComponent(id)}&sk=${followType}`,
                slugOrId: id,
                followType,
            };
        }
        if (parsedUrl.pathname.toLowerCase().startsWith("/search/")) {
            return {
                kind: "search",
                sourceInput: trimmed,
                targetUrl: `${origin}${parsedUrl.pathname}${parsedUrl.search}`,
                slugOrId: parsedUrl.searchParams.get("q") ?? trimmed,
                followType,
            };
        }
        const basePath = parsedUrl.pathname.replace(/\/+$/, "").replace(/\/(followers|following)$/i, "");
        const segments = basePath.split("/").filter(Boolean);
        const slugOrId = segments[segments.length - 1] ?? "";
        if (!slugOrId) {
            throw new Error(`Facebook URL is missing a profile or page path: "${rawInput}"`);
        }
        return {
            kind: "direct",
            sourceInput: trimmed,
            targetUrl: `${origin}${basePath}/${followType}`,
            slugOrId,
            followType,
        };
    }
    const withoutAt = trimmed.startsWith("@") ? trimmed.slice(1).trim() : trimmed;
    if (/^\d{5,}$/.test(withoutAt)) {
        return {
            kind: "direct",
            sourceInput: trimmed,
            targetUrl: `https://www.facebook.com/profile.php?id=${withoutAt}&sk=${followType}`,
            slugOrId: withoutAt,
            followType,
        };
    }
    if (/^[a-zA-Z0-9._-]{2,}$/.test(withoutAt)) {
        return {
            kind: "direct",
            sourceInput: trimmed,
            targetUrl: `https://www.facebook.com/${withoutAt}/${followType}`,
            slugOrId: withoutAt,
            followType,
        };
    }
    return {
        kind: "search",
        sourceInput: trimmed,
        targetUrl: `https://www.facebook.com/search/people/?q=${encodeURIComponent(trimmed)}`,
        slugOrId: trimmed,
        followType,
    };
}
/**
 * Splits newline- or comma-separated inputs into validated targets and per-entry errors.
 */
export function parseBulkInputs(rawText, followType, options = {}) {
    const tokens = rawText
        .split(/[\r\n,]+/)
        .map((entry) => entry.trim())
        .filter(Boolean);
    const valid = [];
    const seenUrls = new Set();
    const invalid = [];
    for (const token of tokens) {
        try {
            const normalized = normalizeTargetInput(token, followType, options);
            if (!seenUrls.has(normalized.targetUrl)) {
                seenUrls.add(normalized.targetUrl);
                valid.push(normalized);
            }
        }
        catch (err) {
            invalid.push({
                input: token,
                reason: err instanceof Error ? err.message : "Invalid input",
            });
        }
    }
    return { valid, invalid };
}
/**
 * Expands a bulk target string according to FollowSelection ("followers", "following", or "both").
 */
export function expandBulkInputs(rawText, selection, options = {}) {
    if (selection !== "both") {
        return parseBulkInputs(rawText, selection, options);
    }
    const tokens = rawText
        .split(/[\r\n,]+/)
        .map((entry) => entry.trim())
        .filter(Boolean);
    const valid = [];
    const seenUrls = new Set();
    const invalid = [];
    for (const token of tokens) {
        for (const ft of ["followers", "following"]) {
            try {
                const normalized = normalizeTargetInput(token, ft, options);
                if (!seenUrls.has(normalized.targetUrl)) {
                    seenUrls.add(normalized.targetUrl);
                    valid.push(normalized);
                }
            }
            catch (err) {
                if (ft === "followers") {
                    invalid.push({
                        input: token,
                        reason: err instanceof Error ? err.message : "Invalid input",
                    });
                }
            }
        }
    }
    return { valid, invalid };
}
