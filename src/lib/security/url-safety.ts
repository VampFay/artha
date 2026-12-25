/**
 * Outbound URL Safety (SSRF Protection)
 * -------------------------------------
 * Validates outbound HTTP/HTTPS URLs before fetching them (webhooks, OIDC
 * discovery/token/userinfo/JWKS, SSO metadata/endpoints, SCIM).
 *
 * Blocks:
 *   - Non-HTTPS schemes (HTTP allowed only when explicitly opted in outside production)
 *   - Embedded credentials (user:pass@host)
 *   - Loopback, RFC 1918 private, link-local, cloud metadata, CGNAT, multicast,
 *     unspecified, and reserved IPv4 addresses
 *   - Loopback, unspecified, unique-local, link-local, multicast, and IPv4-mapped
 *     (dotted-quad or hex) private IPv6 addresses
 *   - Local/internal hostnames (localhost, *.localhost, *.local, *.internal, etc.)
 */

import { promises as dns } from "dns";
import { isIP } from "net";

export class UnsafeUrlError extends Error {
  statusCode = 400;
  code = "UNSAFE_OUTBOUND_URL";

  constructor(message: string) {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

export interface SafeOutboundUrlOptions {
  /** Allow plain http:// only when NODE_ENV !== "production". Defaults to false. */
  allowHttpInDev?: boolean;
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
]);

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map((p) => Number(p));
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) {
    return true;
  }
  const [a, b] = parts;

  // 0.0.0.0/8 (unspecified / current network)
  if (a === 0) return true;
  // 10.0.0.0/8 (RFC 1918)
  if (a === 10) return true;
  // 100.64.0.0/10 (RFC 6598 CGNAT)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 127.0.0.0/8 (loopback)
  if (a === 127) return true;
  // 169.254.0.0/16 (link-local & cloud metadata 169.254.169.254)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 (RFC 1918)
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.0.0.0/24 (IETF protocol assignments)
  if (a === 192 && b === 0 && parts[2] === 0) return true;
  // 192.168.0.0/16 (RFC 1918)
  if (a === 192 && b === 168) return true;
  // 198.18.0.0/15 (benchmarking)
  if (a === 198 && (b === 18 || b === 19)) return true;
  // 224.0.0.0/4 (multicast) and 240.0.0.0/4 (reserved + broadcast)
  if (a >= 224) return true;

  return false;
}

function expandIpv6(ip: string): number[] | null {
  let normalized = ip.toLowerCase();
  const zoneIdx = normalized.indexOf("%");
  if (zoneIdx !== -1) normalized = normalized.slice(0, zoneIdx);

  // Convert trailing dotted-quad IPv4 to two 16-bit groups
  const lastColon = normalized.lastIndexOf(":");
  if (lastColon !== -1 && normalized.includes(".")) {
    const ipv4Part = normalized.slice(lastColon + 1);
    const octets = ipv4Part.split(".").map((p) => Number(p));
    if (octets.length !== 4 || octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
      return null;
    }
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    normalized = `${normalized.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = normalized.split("::");
  if (halves.length > 2) return null;

  const parseGroups = (part: string) =>
    part === "" ? [] : part.split(":").map((g) => parseInt(g, 16));

  const left = parseGroups(halves[0]);
  const right = halves.length === 2 ? parseGroups(halves[1]) : [];
  if (
    left.some((g) => Number.isNaN(g) || g < 0 || g > 0xffff) ||
    right.some((g) => Number.isNaN(g) || g < 0 || g > 0xffff)
  ) {
    return null;
  }

  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }

  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function groupsToIpv4(hi: number, lo: number): string {
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

function isPrivateIpv6(ip: string): boolean {
  const groups = expandIpv6(ip);
  if (!groups) return true;

  // :: (unspecified) and ::1 (loopback)
  const firstSevenZero = groups.slice(0, 7).every((g) => g === 0);
  if (firstSevenZero && (groups[7] === 0 || groups[7] === 1)) return true;

  // IPv4-mapped ::ffff:0:0/96 or IPv4-compatible ::/96
  const firstFiveZero = groups.slice(0, 5).every((g) => g === 0);
  if (firstFiveZero && (groups[5] === 0xffff || groups[5] === 0)) {
    return isPrivateIpv4(groupsToIpv4(groups[6], groups[7]));
  }

  // NAT64 well-known prefix 64:ff9b::/96
  if (
    groups[0] === 0x0064 &&
    groups[1] === 0xff9b &&
    groups.slice(2, 6).every((g) => g === 0)
  ) {
    return isPrivateIpv4(groupsToIpv4(groups[6], groups[7]));
  }

  // 6to4 2002::/16 embedding IPv4
  if (groups[0] === 0x2002) {
    return isPrivateIpv4(groupsToIpv4(groups[1], groups[2]));
  }

  // fc00::/7 (Unique Local Address)
  if ((groups[0] & 0xfe00) === 0xfc00) return true;

  // fe80::/10 (Link-Local)
  if ((groups[0] & 0xffc0) === 0xfe80) return true;

  // ff00::/8 (Multicast)
  if ((groups[0] & 0xff00) === 0xff00) return true;

  return false;
}

export function isPrivateIpAddress(ip: string): boolean {
  const stripped = ip.trim().replace(/^\[|\]$/g, "");
  const version = isIP(stripped);
  if (version === 4) return isPrivateIpv4(stripped);
  if (version === 6) return isPrivateIpv6(stripped);
  return false;
}

/**
 * Validate that an outbound URL is safe against SSRF.
 * Throws UnsafeUrlError if rejected.
 */
export function assertSafeOutboundUrl(
  rawUrl: string,
  options: SafeOutboundUrlOptions = {}
): URL {
  if (!rawUrl || typeof rawUrl !== "string") {
    throw new UnsafeUrlError("URL is required");
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new UnsafeUrlError("Invalid URL");
  }

  const allowHttp =
    options.allowHttpInDev === true && process.env.NODE_ENV !== "production";

  if (parsed.protocol !== "https:" && !(allowHttp && parsed.protocol === "http:")) {
    throw new UnsafeUrlError(
      allowHttp
        ? "URL must use https:// (or http:// in non-production)"
        : "URL must use https://"
    );
  }

  if (parsed.username || parsed.password) {
    throw new UnsafeUrlError("URL must not contain embedded credentials");
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!hostname) {
    throw new UnsafeUrlError("URL must include a hostname");
  }

  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new UnsafeUrlError(`Hostname is not allowed: ${hostname}`);
  }

  const unbracketed = hostname.replace(/^\[|\]$/g, "");
  if (isIP(unbracketed) !== 0 && isPrivateIpAddress(unbracketed)) {
    throw new UnsafeUrlError("URL resolves to a private or reserved IP address");
  }

  return parsed;
}

/**
 * Validate outbound URL including DNS resolution (blocks domains pointing to
 * private/loopback/metadata IPs and DNS rebinding attacks).
 */
export async function assertSafeOutboundUrlWithDns(
  rawUrl: string,
  options: SafeOutboundUrlOptions = {}
): Promise<URL> {
  const parsed = assertSafeOutboundUrl(rawUrl, options);
  const unbracketed = parsed.hostname.replace(/^\[|\]$/g, "");

  if (isIP(unbracketed) !== 0) {
    return parsed;
  }

  let records: { address: string; family: number }[];
  try {
    records = await dns.lookup(unbracketed, { all: true, verbatim: true });
  } catch (err: any) {
    throw new UnsafeUrlError(
      `DNS lookup failed for outbound host ${unbracketed}: ${err?.message || "unknown error"}`
    );
  }

  if (!records || records.length === 0) {
    throw new UnsafeUrlError(`No DNS records found for outbound host ${unbracketed}`);
  }

  for (const rec of records) {
    if (isPrivateIpAddress(rec.address)) {
      throw new UnsafeUrlError(
        `Outbound host ${unbracketed} resolves to a disallowed IP address`
      );
    }
  }

  return parsed;
}
