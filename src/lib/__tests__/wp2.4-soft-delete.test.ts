/**
 * WP 2.4 — Soft-delete extension tests
 *
 * Tests the soft-delete behavior using realistic camelCase Prisma delegates,
 * including safe passthrough when schema models do not declare `deletedAt`.
 */
import { describe, it, expect, vi } from "vitest";
import {
  withSoftDelete,
  isSoftDeleteModel,
  toDelegateName,
  modelHasSoftDeleteColumn,
} from "@/lib/db-soft-delete";

function createMockClient() {
  const calls: { action: string; model: string; args: any }[] = [];

  const makeHandlers = (model: string) => ({
    findUnique: vi.fn(async (args: any) => {
      calls.push({ action: "findUnique", model, args });
      return { id: args.where?.id, found: true };
    }),
    findFirst: vi.fn(async (args: any) => {
      calls.push({ action: "findFirst", model, args });
      return { id: args.where?.id, found: true };
    }),
    findMany: vi.fn(async (args: any) => {
      calls.push({ action: "findMany", model, args });
      return [{ id: "1" }, { id: "2" }];
    }),
    count: vi.fn(async (args: any) => {
      calls.push({ action: "count", model, args });
      return 5;
    }),
    update: vi.fn(async (args: any) => {
      calls.push({ action: "update", model, args });
      return { id: args.where?.id, updated: true };
    }),
    updateMany: vi.fn(async (args: any) => {
      calls.push({ action: "updateMany", model, args });
      return { count: 3 };
    }),
    delete: vi.fn(async (args: any) => {
      calls.push({ action: "delete", model, args });
      return { id: args.where?.id, deleted: true };
    }),
    deleteMany: vi.fn(async (args: any) => {
      calls.push({ action: "deleteMany", model, args });
      return { count: 5 };
    }),
  });

  // Realistic Prisma camelCase delegates ONLY (no PascalCase keys!)
  const delegates: Record<string, ReturnType<typeof makeHandlers>> = {
    document: makeHandlers("document"),
    income: makeHandlers("income"),
    goal: makeHandlers("goal"),
    expense: makeHandlers("expense"),
    assetHolding: makeHandlers("assetHolding"),
    auditLog: makeHandlers("auditLog"),
  };

  const client: any = {
    ...delegates,
    $extends: vi.fn((extension: any) => {
      const extended: any = {};
      for (const [model, handlers] of Object.entries(extension.query || {})) {
        const delegateKey = toDelegateName(model);
        const target = delegates[delegateKey];
        if (!target) continue;
        extended[delegateKey] = {};
        for (const [op, handler] of Object.entries(handlers as any)) {
          extended[delegateKey][op] = (args: any) =>
            (handler as any)({
              args,
              query: (a: any) => target[op as keyof typeof target](a),
              model,
              operation: op,
            });
        }
      }
      extended._baseClient = client;
      return extended;
    }),
  };

  return { client, calls };
}

describe("WP 2.4: Financial Compliance Soft-Delete System", () => {
  describe("isSoftDeleteModel & toDelegateName", () => {
    it("recognizes financial models as soft-delete", () => {
      expect(isSoftDeleteModel("Document")).toBe(true);
      expect(isSoftDeleteModel("Income")).toBe(true);
      expect(isSoftDeleteModel("Expense")).toBe(true);
      expect(isSoftDeleteModel("Goal")).toBe(true);
      expect(isSoftDeleteModel("Liability")).toBe(true);
      expect(isSoftDeleteModel("AssetHolding")).toBe(true);
      expect(isSoftDeleteModel("Entity")).toBe(true);
    });

    it("does NOT mark AuditLog or User as soft-delete", () => {
      expect(isSoftDeleteModel("AuditLog")).toBe(false);
      expect(isSoftDeleteModel("User")).toBe(false);
    });

    it("converts PascalCase model names to camelCase delegate names", () => {
      expect(toDelegateName("Document")).toBe("document");
      expect(toDelegateName("AssetHolding")).toBe("assetHolding");
      expect(toDelegateName("EntityTaxProfile")).toBe("entityTaxProfile");
    });

    it("reports schema models accurately (no crash when deletedAt column is absent)", () => {
      expect(modelHasSoftDeleteColumn("Document")).toBe(false);
    });
  });

  describe("Default passthrough when Prisma schema lacks deletedAt", () => {
    it("does NOT inject deletedAt: null on findMany/update when column is missing", async () => {
      const { client, calls } = createMockClient();
      const extended: any = withSoftDelete(client);
      await extended.document.findMany({ where: { userId: "u1" } });
      await extended.document.update({ where: { id: "d1" }, data: { fileName: "a.pdf" }, includeDeleted: true });
      await extended.document.delete({ where: { id: "d1" } });

      expect(calls[0].args.where.deletedAt).toBeUndefined();
      expect(calls[1].args.where.deletedAt).toBeUndefined();
      expect(calls[1].args.includeDeleted).toBeUndefined();
      expect(calls[2].action).toBe("delete");
    });
  });

  describe("Soft-delete interception when models declare deletedAt", () => {
    const enabled = { modelsWithDeletedAt: ["Document", "Income", "AssetHolding"] };

    it("injects deletedAt: null on findMany by default", async () => {
      const { client, calls } = createMockClient();
      const extended: any = withSoftDelete(client, enabled);
      await extended.document.findMany({ where: { userId: "u1" } });
      const call = calls.find((c) => c.action === "findMany");
      expect(call?.args.where.deletedAt).toBe(null);
      expect(call?.args.where.userId).toBe("u1");
    });

    it("handles omitted args safely on findMany", async () => {
      const { client, calls } = createMockClient();
      const extended: any = withSoftDelete(client, enabled);
      await extended.document.findMany();
      const call = calls.find((c) => c.action === "findMany");
      expect(call?.args.where.deletedAt).toBe(null);
    });

    it("respects includeDeleted opt-in and strips it on reads AND updates", async () => {
      const { client, calls } = createMockClient();
      const extended: any = withSoftDelete(client, enabled);
      await extended.document.findMany({ where: {}, includeDeleted: true });
      await extended.document.update({ where: { id: "doc1" }, data: { fileName: "x.pdf" }, includeDeleted: true });
      await extended.document.updateMany({ where: { userId: "u1" }, data: { fileName: "y.pdf" }, includeDeleted: true });

      expect(calls[0].args.where.deletedAt).toBeUndefined();
      expect(calls[0].args.includeDeleted).toBeUndefined();
      expect(calls[1].args.where.deletedAt).toBeUndefined();
      expect(calls[1].args.includeDeleted).toBeUndefined();
      expect(calls[2].args.where.deletedAt).toBeUndefined();
      expect(calls[2].args.includeDeleted).toBeUndefined();
    });

    it("converts delete -> camelCase update with deletedAt=now", async () => {
      const { client, calls } = createMockClient();
      const extended: any = withSoftDelete(client, enabled);
      await extended.assetHolding.delete({ where: { id: "ah1" } });
      const call = calls.find((c) => c.action === "update" && c.model === "assetHolding");
      expect(call).toBeDefined();
      expect(call?.args.data.deletedAt).toBeInstanceOf(Date);
      expect(call?.args.where.id).toBe("ah1");
    });

    it("converts deleteMany -> camelCase updateMany", async () => {
      const { client, calls } = createMockClient();
      const extended: any = withSoftDelete(client, enabled);
      await extended.document.deleteMany({ where: { userId: "u1" } });
      const call = calls.find((c) => c.action === "updateMany" && c.model === "document");
      expect(call).toBeDefined();
      expect(call?.args.data.deletedAt).toBeInstanceOf(Date);
      expect(call?.args.where.userId).toBe("u1");
    });

    it("injects deletedAt: null on update, findUnique, and count", async () => {
      const { client, calls } = createMockClient();
      const extended: any = withSoftDelete(client, enabled);
      await extended.document.update({ where: { id: "doc1" }, data: { fileName: "renamed.pdf" } });
      await extended.document.findUnique({ where: { id: "doc1" } });
      await extended.document.count({ where: { userId: "u1" } });
      expect(calls[0].args.where.deletedAt).toBe(null);
      expect(calls[1].args.where.deletedAt).toBe(null);
      expect(calls[2].args.where.deletedAt).toBe(null);
    });
  });

  describe("Coverage and edge cases", () => {
    it("source code lists all financial models and GDPR helpers", () => {
      const fs = require("fs");
      const path = require("path");
      const src = fs.readFileSync(path.resolve(process.cwd(), "src/lib/db-soft-delete.ts"), "utf-8");
      expect(src).toContain('"Document"');
      expect(src).toContain('"Income"');
      expect(src).toContain('"Expense"');
      expect(src).toContain('"Goal"');
      expect(src).toContain('"Liability"');
      expect(src).toContain('"AssetHolding"');
      expect(src).toContain('"Entity"');
      expect(src).toContain('"EntityTransaction"');
      expect(src).toContain('"EntityTaxProfile"');
      expect(src).toContain("restoreSoftDeleted");
      expect(src).toContain("hardDelete");
      expect(src).toContain("listDeleted");
    });
  });
});
