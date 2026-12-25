/**
 * Webhook management
 * GET  /api/v1/webhooks
 * POST /api/v1/webhooks
 */

import { NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireAuth, requirePermission, errorResponse } from "@/lib/security/middleware";
import { appendAuditEntry } from "@/lib/security/audit-chain";
import { encryptWebhookSecret, generateWebhookSecret } from "@/lib/security/webhooks";
import { assertSafeOutboundUrl } from "@/lib/security/url-safety";

const CreateWebhookSchema = z.object({
  url: z.string().url().max(2048).superRefine((val, ctx) => {
    try {
      assertSafeOutboundUrl(val);
    } catch (err: any) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: err?.message || "Unsafe webhook URL",
      });
    }
  }),
  events: z.array(z.string().min(1).max(100)).max(50).default([]),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    requirePermission(ctx, "webhooks", "read");
    if (!ctx.tenantId) return errorResponse({ message: "No tenant", statusCode: 400 });

    const webhooks = await db.webhook.findMany({
      where: { tenantId: ctx.tenantId },
      select: {
        id: true, url: true, eventsJson: true, isActive: true,
        failureCount: true, lastDeliveryAt: true, createdAt: true, updatedAt: true,
      },
    });

    return Response.json({
      data: webhooks.map((w) => ({
        ...w,
        events: w.eventsJson ? JSON.parse(w.eventsJson) : [],
        eventsJson: undefined,
      })),
    });
  } catch (err: any) {
    return errorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    requirePermission(ctx, "webhooks", "write");
    if (!ctx.tenantId) return errorResponse({ message: "No tenant", statusCode: 400 });

    const body = await req.json();
    const parsed = CreateWebhookSchema.safeParse(body);
    if (!parsed.success) {
      return errorResponse({
        message: `Validation error: ${parsed.error.issues.map((i) => i.message).join(", ")}`,
        statusCode: 400,
        code: "VALIDATION_ERROR",
      });
    }

    const secret = generateWebhookSecret();
    const encryptedSecret = await encryptWebhookSecret(secret);

    const webhook = await db.webhook.create({
      data: {
        tenantId: ctx.tenantId,
        url: parsed.data.url,
        eventsJson: JSON.stringify(parsed.data.events),
        secretHash: encryptedSecret,
        isActive: true,
      },
    });

    await appendAuditEntry({
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      actorType: ctx.actorType,
      action: "webhook.created",
      details: { webhookId: webhook.id, url: parsed.data.url, events: parsed.data.events },
      ipAddress: ctx.ipAddress,
    });

    // Return secret ONCE
    return Response.json({
      data: {
        id: webhook.id,
        url: webhook.url,
        events: parsed.data.events,
        secret,
      },
    }, { status: 201 });
  } catch (err: any) {
    return errorResponse(err);
  }
}
