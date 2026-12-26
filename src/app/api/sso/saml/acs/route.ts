/**
 * SAML Assertion Consumer Service (ACS)
 * POST /api/sso/saml/acs
 * Receives SAML Response from IdP, validates, JIT-provisions user, sets session.
 */

import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  SamlValidationError,
  validateSamlResponse,
} from "@/lib/security/saml";
import { recordSecurityEvent } from "@/lib/security/events";

const SP_ENTITY_ID = process.env.SAML_SP_ENTITY_ID || "https://artha.ai/saml";

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const samlResponseRaw = formData.get("SAMLResponse");
    const relayStateRaw = formData.get("RelayState");

    if (typeof samlResponseRaw !== "string" || typeof relayStateRaw !== "string" || !samlResponseRaw || !relayStateRaw) {
      return NextResponse.json({ error: "Missing SAMLResponse or RelayState" }, { status: 400 });
    }

    const samlResponseB64 = samlResponseRaw;
    const relayState = relayStateRaw;

    // Look up tenant
    const tenant = await db.tenant.findUnique({ where: { slug: relayState } });
    if (!tenant) return NextResponse.json({ error: "Unknown tenant" }, { status: 404 });

    const conn = await db.ssoConnection.findFirst({
      where: { tenantId: tenant.id, provider: "saml", isActive: true },
    });
    if (!conn) return NextResponse.json({ error: "SAML not configured" }, { status: 400 });

    // Strict fail-closed validation: rejects unsigned assertions, XXE payloads,
    // missing IdP certificate, and unverified XML signatures (no cookie minting).
    try {
      validateSamlResponse(samlResponseB64, {
        idpCert: conn.x509Cert,
        expectedIssuer: conn.entityId,
        expectedAudience: SP_ENTITY_ID,
      });
    } catch (validationErr) {
      if (validationErr instanceof SamlValidationError) {
        await recordSecurityEvent({
          eventType: "sso_failed",
          severity: validationErr.statusCode === 401 ? "high" : "medium",
          tenantId: tenant.id,
          ipAddress: req.headers.get("x-forwarded-for")?.split(",")[0].trim(),
          details: {
            provider: "saml",
            code: validationErr.code,
            reason: validationErr.message,
          },
        });
        return NextResponse.json(
          { error: validationErr.message, code: validationErr.code },
          { status: validationErr.statusCode }
        );
      }
      throw validationErr;
    }

    // Fail closed — sessions must never be minted without full XML-DSig verification.
    return NextResponse.json(
      { error: "SAML XML signature verification is not enabled", code: "SAML_VERIFIER_UNAVAILABLE" },
      { status: 501 }
    );
  } catch (err: any) {
    console.error("SAML ACS error:", err);
    return NextResponse.json(
      { error: "SAML authentication failed" },
      { status: 500 }
    );
  }
}
