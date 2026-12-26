/**
 * SSO connections for current tenant
 * GET  /api/v1/tenants/current/sso
 * POST /api/v1/tenants/current/sso
 */

import { NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireAuth, requirePermission, errorResponse } from "@/lib/security/middleware";
import { encryptField } from "@/lib/security/field-encryption";
import { appendAuditEntry } from "@/lib/security/audit-chain";
import { assertSafeOutboundUrl } from "@/lib/security/url-safety";

const safeUrlSchema = z
  .string()
  .url()
  .max(2048)
  .superRefine((val, ctx) => {
    try {
      assertSafeOutboundUrl(val);
    } catch (err: any) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: err?.message || "Unsafe URL",
      });
    }
  });

const CreateSsoConnectionSchema = z.object({
  provider: z.enum(["saml", "oidc", "azure_ad", "okta", "google"]),
  entityId: z.string().min(1).max(1024).optional(),
  ssoUrl: safeUrlSchema.optional(),
  sloUrl: safeUrlSchema.optional(),
  x509Cert: z.string().max(16384).optional(),
  metadataXml: z.string().max(262144).optional(),
  oidcIssuer: safeUrlSchema.optional(),
  oidcClientId: z.string().min(1).max(512).optional(),
  oidcClientSecret: z.string().min(1).max(2048).optional(),
  oidcDiscoveryUrl: safeUrlSchema.optional(),
  jitProvisioning: z.boolean().optional(),
  scimEndpoint: safeUrlSchema.optional(),
  scimToken: z.string().min(1).max(2048).optional(),
  domains: z.array(z.string().min(1).max(255)).max(100).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    requirePermission(ctx, "sso", "read");
    if (!ctx.tenantId) return errorResponse({ message: "No tenant", statusCode: 400 });

    const connections = await db.ssoConnection.findMany({
      where: { tenantId: ctx.tenantId },
      select: {
        id: true, provider: true, entityId: true, ssoUrl: true,
        oidcIssuer: true, oidcClientId: true, oidcDiscoveryUrl: true,
        jitProvisioning: true, scimEndpoint: true,
        domainsJson: true, isActive: true, createdAt: true, updatedAt: true,
      },
    });

    return Response.json({ data: connections });
  } catch (err: any) {
    return errorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    requirePermission(ctx, "sso", "write");
    if (!ctx.tenantId) return errorResponse({ message: "No tenant", statusCode: 400 });

    const body = await req.json();
    const parsed = CreateSsoConnectionSchema.safeParse(body);
    if (!parsed.success) {
      return errorResponse({
        message: `Validation error: ${parsed.error.issues.map((i) => i.message).join(", ")}`,
        statusCode: 400,
        code: "VALIDATION_ERROR",
      });
    }
    const v = parsed.data;

    const data: any = {
      tenantId: ctx.tenantId,
      provider: v.provider,
      entityId: v.entityId,
      ssoUrl: v.ssoUrl,
      sloUrl: v.sloUrl,
      x509Cert: v.x509Cert,
      metadataXml: v.metadataXml,
      oidcIssuer: v.oidcIssuer,
      oidcClientId: v.oidcClientId,
      oidcDiscoveryUrl: v.oidcDiscoveryUrl,
      jitProvisioning: v.jitProvisioning ?? true,
      scimEndpoint: v.scimEndpoint,
      domainsJson: v.domains ? JSON.stringify(v.domains) : null,
      isActive: true,
    };

    if (v.oidcClientSecret) {
      data.oidcClientSecretEnc = await encryptField(v.oidcClientSecret);
    }
    if (v.scimToken) {
      data.scimTokenEnc = await encryptField(v.scimToken);
    }

    const conn = await db.ssoConnection.create({ data });

    await appendAuditEntry({
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      actorType: ctx.actorType,
      action: "sso.connection.created",
      details: { provider: v.provider, id: conn.id },
      ipAddress: ctx.ipAddress,
    });

    return Response.json({ data: { id: conn.id, provider: conn.provider } }, { status: 201 });
  } catch (err: any) {
    return errorResponse(err);
  }
}
