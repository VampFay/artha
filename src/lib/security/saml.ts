/**
 * SAML 2.0 Service Provider
 * -------------------------
 * Implements the SAML 2.0 SP-initiated SSO flow:
 *   1. User accesses /api/sso/saml/login?tenant=acme-bank
 *   2. SP generates AuthnRequest, redirects to IdP SSO URL
 *   3. User authenticates at IdP
 *   4. IdP POSTs SAML Response to /api/sso/saml/acs
 *   5. SP validates Response, extracts NameID + attributes
 *   6. JIT-provisions user if needed, creates session
 *
 * Dependencies: saml2-js (or @node-saml/passport-saml)
 * For now, implements raw XML parsing without external deps to avoid install burden.
 * Production: replace with @node-saml/passport-saml.
 */

import { X509Certificate } from "crypto";
import { deflateRawSync } from "zlib";
import { db } from "../db";
import { encryptField, decryptField } from "./field-encryption";

export class SamlValidationError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string, statusCode = 401, code = "SAML_VALIDATION_FAILED") {
    super(message);
    this.name = "SamlValidationError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface SamlValidationOptions {
  idpCert?: string | null;
  expectedIssuer?: string | null;
  expectedAudience?: string | null;
  expectedInResponseTo?: string | null;
  clockSkewSeconds?: number;
}

const MAX_SAML_RESPONSE_BYTES = 512 * 1024; // 512 KiB

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export interface SamlAuthnRequestParams {
  id: string;
  issueInstant: string;
  destination: string; // IdP SSO URL
  acsUrl: string; // our ACS endpoint
  entityId: string; // our SP entity ID
}

export interface SamlAssertionAttrs {
  nameId: string;
  nameIdFormat: string;
  email?: string;
  firstName?: string;
  lastName?: string;
  groups?: string[];
  attributes: Record<string, string>;
}

/**
 * Generate a SAML AuthnRequest XML.
 */
export function buildAuthnRequest(params: SamlAuthnRequestParams): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"
                    xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"
                    ID="_${escapeXml(params.id)}"
                    Version="2.0"
                    IssueInstant="${escapeXml(params.issueInstant)}"
                    Destination="${escapeXml(params.destination)}"
                    AssertionConsumerServiceURL="${escapeXml(params.acsUrl)}"
                    ProtocolBinding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST">
  <saml:Issuer>${escapeXml(params.entityId)}</saml:Issuer>
  <samlp:NameIDPolicy Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress"
                       AllowCreate="true"/>
</samlp:AuthnRequest>`;
}

/**
 * Generate a SAML logout request.
 */
export function buildLogoutRequest(params: {
  id: string;
  nameId: string;
  destination: string;
  entityId: string;
}): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<samlp:LogoutRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"
                      xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"
                      ID="_${escapeXml(params.id)}"
                      Version="2.0"
                      IssueInstant="${new Date().toISOString()}"
                      Destination="${escapeXml(params.destination)}">
  <saml:Issuer>${escapeXml(params.entityId)}</saml:Issuer>
  <saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">${escapeXml(params.nameId)}</saml:NameID>
</samlp:LogoutRequest>`;
}

/**
 * Base64-deflate encode a SAML message for URL transport.
 */
export function encodeSamlMessage(xml: string): string {
  const deflated = deflateRawSync(xml);
  return deflated.toString("base64");
}

function parseIsoTime(value: string | undefined): number | null {
  if (!value) return null;
  const ts = Date.parse(value);
  return Number.isNaN(ts) ? null : ts;
}

/**
 * Strictly validate a SAML Response (fail-closed).
 * Rejects XXE constructs, missing IdP X.509 certificate, unsigned assertions,
 * issuer/audience/InResponseTo/validity-window failures, and refuses to accept
 * assertions until a vetted XML-DSig verifier (@node-saml/passport-saml or
 * xml-crypto) is configured.
 */
export function validateSamlResponse(
  b64Response: string,
  options: SamlValidationOptions = {}
): never {
  if (!b64Response || typeof b64Response !== "string") {
    throw new SamlValidationError("Missing SAMLResponse", 400, "SAML_MISSING_RESPONSE");
  }

  const decoded = Buffer.from(b64Response, "base64");
  if (decoded.length === 0 || decoded.length > MAX_SAML_RESPONSE_BYTES) {
    throw new SamlValidationError("Invalid SAMLResponse size", 400, "SAML_INVALID_SIZE");
  }

  const xml = decoded.toString("utf8");

  // XXE / DTD protection
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) {
    throw new SamlValidationError(
      "SAML response contains disallowed DTD/ENTITY declarations",
      400,
      "SAML_XXE_REJECTED"
    );
  }

  // Require tenant IdP X.509 certificate and verify it parses
  if (!options.idpCert || !options.idpCert.trim()) {
    throw new SamlValidationError(
      "SAML IdP X.509 certificate is not configured",
      501,
      "SAML_NOT_CONFIGURED"
    );
  }

  try {
    // Validates PEM/DER X.509 certificate structure
    new X509Certificate(options.idpCert.trim());
  } catch {
    throw new SamlValidationError(
      "Configured SAML IdP X.509 certificate is invalid",
      501,
      "SAML_INVALID_CERT"
    );
  }

  // Reject unsigned responses immediately
  const hasSignature = /<(?:ds:)?Signature[\s>]/i.test(xml) && /<(?:ds:)?SignatureValue[\s>]/i.test(xml);
  if (!hasSignature) {
    throw new SamlValidationError(
      "Unsigned SAML response rejected",
      401,
      "SAML_UNSIGNED"
    );
  }

  // Check expected InResponseTo when provided
  if (options.expectedInResponseTo) {
    const inRespMatch = xml.match(/\bInResponseTo="([^"]+)"/);
    if (!inRespMatch || inRespMatch[1] !== options.expectedInResponseTo) {
      throw new SamlValidationError(
        "SAML InResponseTo mismatch",
        401,
        "SAML_IN_RESPONSE_TO_MISMATCH"
      );
    }
  }

  // Check expected Issuer when provided
  if (options.expectedIssuer) {
    const issuerMatch = xml.match(/<(?:saml\d?:)?Issuer[^>]*>([^<]+)<\/(?:saml\d?:)?Issuer>/);
    if (!issuerMatch || issuerMatch[1].trim() !== options.expectedIssuer.trim()) {
      throw new SamlValidationError(
        "SAML Issuer mismatch",
        401,
        "SAML_ISSUER_MISMATCH"
      );
    }
  }

  // Check expected Audience when provided
  if (options.expectedAudience) {
    const audMatch = xml.match(/<(?:saml\d?:)?Audience[^>]*>([^<]+)<\/(?:saml\d?:)?Audience>/);
    if (!audMatch || audMatch[1].trim() !== options.expectedAudience.trim()) {
      throw new SamlValidationError(
        "SAML Audience mismatch",
        401,
        "SAML_AUDIENCE_MISMATCH"
      );
    }
  }

  // Check Conditions NotBefore / NotOnOrAfter with clock skew
  const skewMs = Math.max(0, options.clockSkewSeconds ?? 120) * 1000;
  const now = Date.now();
  const notBeforeMatch = xml.match(/\bNotBefore="([^"]+)"/);
  const notOnOrAfterMatch = xml.match(/\bNotOnOrAfter="([^"]+)"/);
  if (notBeforeMatch) {
    const nb = parseIsoTime(notBeforeMatch[1]);
    if (nb === null || now + skewMs < nb) {
      throw new SamlValidationError(
        "SAML assertion is not yet valid",
        401,
        "SAML_NOT_YET_VALID"
      );
    }
  }
  if (notOnOrAfterMatch) {
    const noa = parseIsoTime(notOnOrAfterMatch[1]);
    if (noa === null || now - skewMs >= noa) {
      throw new SamlValidationError(
        "SAML assertion has expired",
        401,
        "SAML_EXPIRED"
      );
    }
  }

  // Fail closed: full canonicalized XML-DSig verification requires a vetted library.
  throw new SamlValidationError(
    "SAML XML signature verification is not implemented in this build; install and configure @node-saml/passport-saml or xml-crypto",
    501,
    "SAML_VERIFIER_UNAVAILABLE"
  );
}

/**
 * Legacy helper — fails closed so unsigned/regex-parsed SAML assertions can never
 * be accepted for authentication.
 */
export function parseSamlResponse(
  b64Response: string,
  options: SamlValidationOptions = {}
): never {
  return validateSamlResponse(b64Response, options);
}

/**
 * Look up an SSO connection by email domain (for auto-routing).
 */
export async function findSsoConnectionByEmail(email: string) {
  const domain = email.split("@")[1];
  if (!domain) return null;

  const connections = await db.ssoConnection.findMany({
    where: { isActive: true },
  });

  for (const conn of connections) {
    if (!conn.domainsJson) continue;
    try {
      const domains: string[] = JSON.parse(conn.domainsJson);
      if (domains.includes(domain)) return conn;
    } catch {}
  }
  return null;
}

/**
 * Look up SSO connection by tenant slug.
 */
export async function findSsoConnectionByTenantSlug(slug: string) {
  const tenant = await db.tenant.findUnique({ where: { slug } });
  if (!tenant) return null;
  return db.ssoConnection.findFirst({
    where: { tenantId: tenant.id, isActive: true },
  });
}

/**
 * JIT-provision a user from SAML attributes.
 */
export async function provisionSamlUser(
  tenantId: string,
  attrs: SamlAssertionAttrs,
  roleId?: string
): Promise<{ userId: string; isNew: boolean }> {
  const rawEmail = attrs.email || attrs.nameId;
  const email = rawEmail?.trim().toLowerCase();
  if (!email) throw new Error("SAML assertion missing email");

  // Check if user exists
  const existing = await db.user.findUnique({ where: { email } });
  if (existing) {
    if (existing.tenantId !== tenantId) {
      throw new SamlValidationError(
        "Cross-tenant SSO account linking is not permitted",
        403,
        "SAML_TENANT_MISMATCH"
      );
    }
    const userRole = await db.userRole.findUnique({
      where: { userId_tenantId: { userId: existing.id, tenantId } },
    });
    if (!userRole && roleId) {
      await db.userRole.create({
        data: { userId: existing.id, tenantId, roleId, assignedBy: "sso-jit" },
      });
    }
    return { userId: existing.id, isNew: false };
  }

  // Create new user (no password — they auth via SSO)
  const newUser = await db.user.create({
    data: {
      email,
      name: [attrs.firstName, attrs.lastName].filter(Boolean).join(" ") || email,
      passwordHash: "!sso-only!", // cannot login via password
      role: "user",
      tenantId,
    },
  });

  if (roleId) {
    await db.userRole.create({
      data: { userId: newUser.id, tenantId, roleId, assignedBy: "sso-jit" },
    });
  }

  return { userId: newUser.id, isNew: true };
}

/**
 * Decrypt an OIDC client secret stored in DB.
 */
export async function getOidcClientSecret(connId: string): Promise<string | null> {
  const conn = await db.ssoConnection.findUnique({ where: { id: connId } });
  if (!conn?.oidcClientSecretEnc) return null;
  return decryptField(conn.oidcClientSecretEnc);
}

/**
 * Encrypt an OIDC client secret for storage.
 */
export async function setOidcClientSecret(connId: string, secret: string): Promise<void> {
  const enc = await encryptField(secret);
  await db.ssoConnection.update({
    where: { id: connId },
    data: { oidcClientSecretEnc: enc },
  });
}
