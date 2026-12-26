/**
 * OIDC (OpenID Connect) Client
 * ----------------------------
 * Implements the OIDC Authorization Code flow:
 *   1. User accesses /api/sso/oidc/login?tenant=acme-bank
 *   2. Redirect to IdP authorization endpoint
 *   3. IdP redirects back with ?code=...
 *   4. Exchange code for tokens at IdP token endpoint
 *   5. Verify ID token JWT, extract userinfo
 *   6. JIT-provision user, create session
 *
 * Supports: Azure AD, Okta, Google, Keycloak, Auth0.
 */

import { randomBytes, timingSafeEqual } from "crypto";
import { db } from "../db";
import { getOidcClientSecret } from "./saml";
import { assertSafeOutboundUrl } from "./url-safety";

export interface OidcConfig {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  userinfoEndpoint: string;
  jwksUri: string;
}

export interface OidcTokenResponse {
  access_token: string;
  id_token: string;
  refresh_token?: string;
  token_type: "Bearer";
  expires_in: number;
  scope: string;
}

export interface OidcUserInfo {
  sub: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  given_name?: string;
  family_name?: string;
  picture?: string;
  groups?: string[];
}

/**
 * Discover OIDC config from issuer's well-known endpoint.
 */
export async function discoverOidcConfig(issuer: string): Promise<OidcConfig> {
  const url = `${issuer.replace(/\/$/, "")}/.well-known/openid-configuration`;
  assertSafeOutboundUrl(url);
  const res = await fetch(url, { redirect: "error" });
  if (!res.ok) throw new Error(`OIDC discovery failed: ${res.status}`);
  const doc = await res.json();

  const config: OidcConfig = {
    issuer: doc.issuer,
    authorizationEndpoint: doc.authorization_endpoint,
    tokenEndpoint: doc.token_endpoint,
    userinfoEndpoint: doc.userinfo_endpoint,
    jwksUri: doc.jwks_uri,
  };

  assertSafeOutboundUrl(config.authorizationEndpoint);
  assertSafeOutboundUrl(config.tokenEndpoint);
  assertSafeOutboundUrl(config.userinfoEndpoint);
  assertSafeOutboundUrl(config.jwksUri);

  return config;
}

/**
 * Build the authorization URL (step 1-2).
 */
export function buildAuthorizationUrl(params: {
  authorizationEndpoint: string;
  clientId: string;
  redirectUri: string;
  state: string;
  nonce: string;
  scope?: string;
}): string {
  const url = new URL(params.authorizationEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("state", params.state);
  url.searchParams.set("nonce", params.nonce);
  url.searchParams.set("scope", params.scope || "openid email profile");
  return url.toString();
}

/**
 * Generate state + nonce for CSRF protection.
 */
export function generateOidcState(): { state: string; nonce: string } {
  return {
    state: randomBytes(16).toString("hex"),
    nonce: randomBytes(16).toString("hex"),
  };
}

/**
 * Exchange authorization code for tokens (step 4).
 */
export async function exchangeCodeForTokens(params: {
  tokenEndpoint: string;
  clientId: string;
  clientSecret: string;
  code: string;
  redirectUri: string;
}): Promise<OidcTokenResponse> {
  assertSafeOutboundUrl(params.tokenEndpoint);
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: params.code,
    redirect_uri: params.redirectUri,
    client_id: params.clientId,
    client_secret: params.clientSecret,
  });

  const res = await fetch(params.tokenEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    redirect: "error",
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Token exchange failed: ${res.status} ${errText}`);
  }

  return res.json();
}

/**
 * Verify an OIDC ID token.
 * Checks: signature (via JWKS), issuer, audience, nonce (mandatory), expiration.
 */
export async function verifyIdToken(params: {
  idToken: string;
  issuer: string;
  clientId: string;
  nonce: string;
  jwksUri: string;
}): Promise<{ payload: any }> {
  if (!params.nonce || typeof params.nonce !== "string") {
    throw new Error("Expected nonce is required for OIDC ID token verification");
  }
  assertSafeOutboundUrl(params.jwksUri);

  // Use jose's remote JWKS verification
  const { createRemoteJWKSet, jwtVerify } = await import("jose");
  const remoteJwks = createRemoteJWKSet(new URL(params.jwksUri));

  const { payload } = await jwtVerify(
    params.idToken,
    async (protectedHeader: any, _token: any) => {
      return remoteJwks(protectedHeader, _token);
    },
    {
      issuer: params.issuer,
      audience: params.clientId,
    }
  );

  // Nonce MUST be present and match exactly (constant-time compare)
  if (typeof payload.nonce !== "string" || payload.nonce.length === 0) {
    throw new Error("Missing nonce claim in ID token — possible replay attack");
  }
  const expectedBuf = Buffer.from(params.nonce, "utf8");
  const actualBuf = Buffer.from(payload.nonce, "utf8");
  if (
    expectedBuf.length !== actualBuf.length ||
    !timingSafeEqual(expectedBuf, actualBuf)
  ) {
    throw new Error("Nonce mismatch — possible replay attack");
  }

  return { payload };
}

/**
 * Fetch userinfo from IdP.
 */
export async function fetchUserinfo(
  userinfoEndpoint: string,
  accessToken: string
): Promise<OidcUserInfo> {
  assertSafeOutboundUrl(userinfoEndpoint);
  const res = await fetch(userinfoEndpoint, {
    headers: { Authorization: `Bearer ${accessToken}` },
    redirect: "error",
  });
  if (!res.ok) throw new Error(`Userinfo fetch failed: ${res.status}`);
  return res.json();
}

export interface OidcIdTokenClaims {
  sub?: string;
  email?: string;
  email_verified?: boolean;
}

/**
 * JIT-provision a user from OIDC userinfo.
 * Requires verified email and prevents cross-tenant email account takeover.
 */
export async function provisionOidcUser(
  tenantId: string,
  info: OidcUserInfo,
  roleId?: string,
  idTokenClaims?: OidcIdTokenClaims
): Promise<{ userId: string; isNew: boolean }> {
  const email = info.email?.trim().toLowerCase();
  if (!email) throw new Error("OIDC userinfo missing email");

  if (info.email_verified !== true) {
    throw new Error("OIDC email must be verified before provisioning or linking");
  }

  if (idTokenClaims) {
    if (idTokenClaims.sub && info.sub && idTokenClaims.sub !== info.sub) {
      throw new Error("OIDC subject mismatch between ID token and userinfo");
    }
    const tokenEmail = idTokenClaims.email?.trim().toLowerCase();
    if (!tokenEmail || tokenEmail !== email) {
      throw new Error("OIDC email mismatch between ID token and userinfo");
    }
    if (idTokenClaims.email_verified === false) {
      throw new Error("OIDC ID token email is not verified");
    }
  }

  const existing = await db.user.findUnique({ where: { email } });
  if (existing) {
    if (existing.tenantId !== tenantId) {
      throw new Error("Cross-tenant OIDC email linking is not allowed");
    }
    const userRole = await db.userRole.findUnique({
      where: { userId_tenantId: { userId: existing.id, tenantId } },
    });
    if (!userRole && roleId) {
      await db.userRole.create({
        data: { userId: existing.id, tenantId, roleId, assignedBy: "oidc-jit" },
      });
    }
    return { userId: existing.id, isNew: false };
  }

  const newUser = await db.user.create({
    data: {
      email,
      name: info.name || [info.given_name, info.family_name].filter(Boolean).join(" ") || email,
      passwordHash: "!sso-only!",
      role: "user",
      tenantId,
    },
  });

  if (roleId) {
    await db.userRole.create({
      data: { userId: newUser.id, tenantId, roleId, assignedBy: "oidc-jit" },
    });
  }

  return { userId: newUser.id, isNew: true };
}
