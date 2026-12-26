/**
 * Prisma Soft-Delete Extension
 * -----------------------------
 * WP2.4 — Convert DELETE operations into soft-deletes for financial models.
 *
 * Uses Prisma Client Extensions API (the modern replacement for $use middleware,
 * which was deprecated in Prisma 6+).
 *
 * Safety:
 *   - Only injects `deletedAt` filters / rewrites `delete` -> `update` for models
 *     that ACTUALLY declare a `deletedAt` field in Prisma's DMMF (or explicitly
 *     passed via options for testing). This prevents runtime crashes while schema
 *     models have not yet added a `deletedAt` column.
 *   - Always resolves Prisma model delegates using camelCase (`document`, `assetHolding`, ...).
 *   - Always strips `includeDeleted` from forwarded Prisma args (including update/updateMany).
 */
import { Prisma, PrismaClient } from "@prisma/client";

const SOFT_DELETE_MODELS = [
  "Document",
  "DocumentChunk",
  "Income",
  "Expense",
  "Goal",
  "Liability",
  "AssetHolding",
  "Entity",
  "EntityTransaction",
  "EntityTaxProfile",
  "Subscription",
  "Nominee",
] as const;

type SoftDeleteModel = (typeof SOFT_DELETE_MODELS)[number];

export interface SoftDeleteOptions {
  /** Override the set of models known to have a `deletedAt` column (useful for tests). */
  modelsWithDeletedAt?: Iterable<string>;
}

/**
 * Convert PascalCase Prisma model name to camelCase delegate property name.
 * e.g. "AssetHolding" -> "assetHolding", "Document" -> "document"
 */
export function toDelegateName(model: string): string {
  if (!model) return model;
  return model.charAt(0).toLowerCase() + model.slice(1);
}

/**
 * Detect which models actually define a `deletedAt` field in the generated Prisma schema.
 */
function getSchemaModelsWithDeletedAt(): Set<string> {
  const models = (Prisma as any)?.dmmf?.datamodel?.models;
  const result = new Set<string>();
  if (!Array.isArray(models)) return result;
  for (const m of models) {
    if (Array.isArray(m.fields) && m.fields.some((f: any) => f.name === "deletedAt")) {
      result.add(m.name);
    }
  }
  return result;
}

/**
 * Returns true if the given model declares a `deletedAt` column in the current Prisma schema.
 */
export function modelHasSoftDeleteColumn(model: string): boolean {
  return getSchemaModelsWithDeletedAt().has(model);
}

function getDelegate(client: any, model: string): any {
  const camel = toDelegateName(model);
  if (client && client[camel]) return client[camel];
  throw new Error(`Prisma delegate "${camel}" not found for model "${model}"`);
}

function stripIncludeDeleted(args: any): boolean {
  if (!args || typeof args !== "object") return false;
  const includeDeleted = Boolean(args.includeDeleted);
  if ("includeDeleted" in args) {
    delete args.includeDeleted;
  }
  return includeDeleted;
}

/**
 * Apply the soft-delete extension to a Prisma client.
 *
 * Usage:
 *   import { PrismaClient } from "@prisma/client";
 *   import { withSoftDelete } from "@/lib/db-soft-delete";
 *   const prisma = withSoftDelete(new PrismaClient());
 */
export function withSoftDelete<T extends PrismaClient>(
  client: T,
  options: SoftDeleteOptions = {}
): T {
  const activeModels = options.modelsWithDeletedAt
    ? new Set(options.modelsWithDeletedAt)
    : getSchemaModelsWithDeletedAt();

  return (client as any).$extends({
    name: "soft-delete",
    query: {
      ...Object.fromEntries(
        SOFT_DELETE_MODELS.map((model) => {
          const enabled = activeModels.has(model);

          const filterDeleted = async ({ args, query }: { args: any; query: any }) => {
            const safeArgs = args ?? {};
            const includeDeleted = stripIncludeDeleted(safeArgs);
            if (enabled && !includeDeleted && safeArgs.where?.deletedAt === undefined) {
              safeArgs.where = { ...safeArgs.where, deletedAt: null };
            }
            return query(safeArgs);
          };

          return [
            model,
            {
              findUnique: filterDeleted,
              findFirst: filterDeleted,
              findMany: filterDeleted,
              count: filterDeleted,
              aggregate: filterDeleted,

              async delete({ args, query }: { args: any; query: any }) {
                const safeArgs = args ?? {};
                stripIncludeDeleted(safeArgs);
                if (!enabled) return query(safeArgs);
                return getDelegate(client, model).update({
                  ...safeArgs,
                  data: { deletedAt: new Date() },
                });
              },

              async deleteMany({ args, query }: { args: any; query: any }) {
                const safeArgs = args ?? {};
                stripIncludeDeleted(safeArgs);
                if (!enabled) return query(safeArgs);
                return getDelegate(client, model).updateMany({
                  ...safeArgs,
                  data: { deletedAt: new Date() },
                });
              },

              async update({ args, query }: { args: any; query: any }) {
                const safeArgs = args ?? {};
                const includeDeleted = stripIncludeDeleted(safeArgs);
                if (enabled && !includeDeleted && safeArgs.where?.deletedAt === undefined) {
                  safeArgs.where = { ...safeArgs.where, deletedAt: null };
                }
                return query(safeArgs);
              },

              async updateMany({ args, query }: { args: any; query: any }) {
                const safeArgs = args ?? {};
                const includeDeleted = stripIncludeDeleted(safeArgs);
                if (enabled && !includeDeleted && safeArgs.where?.deletedAt === undefined) {
                  safeArgs.where = { ...safeArgs.where, deletedAt: null };
                }
                return query(safeArgs);
              },
            },
          ];
        })
      ),
    },
  }) as T;
}

/**
 * Helper: hard-delete (bypass soft-delete) for GDPR right-to-be-forgotten.
 * Use sparingly.
 */
export async function hardDelete(
  prisma: PrismaClient,
  model: string,
  where: Record<string, unknown>
): Promise<unknown> {
  const baseClient = (prisma as any)._baseClient || prisma;
  return await getDelegate(baseClient, model).delete({ where });
}

/**
 * Helper: restore a soft-deleted record.
 */
export async function restoreSoftDeleted(
  prisma: PrismaClient,
  model: string,
  where: Record<string, unknown>
): Promise<unknown> {
  if (!modelHasSoftDeleteColumn(model)) {
    throw new Error(`Model "${model}" does not have a deletedAt column`);
  }
  const baseClient = (prisma as any)._baseClient || prisma;
  return await getDelegate(baseClient, model).updateMany({
    where: { ...where, deletedAt: { not: null } },
    data: { deletedAt: null },
  });
}

/**
 * Helper: list deleted records (for admin restore UI).
 */
export async function listDeleted(
  prisma: PrismaClient,
  model: string,
  where: Record<string, unknown> = {}
): Promise<unknown[]> {
  if (!modelHasSoftDeleteColumn(model)) {
    return [];
  }
  const baseClient = (prisma as any)._baseClient || prisma;
  return await getDelegate(baseClient, model).findMany({
    where: { ...where, deletedAt: { not: null } },
  });
}

/**
 * For test purposes — check whether a model is in the soft-delete list.
 */
export function isSoftDeleteModel(model: string): boolean {
  return SOFT_DELETE_MODELS.includes(model as SoftDeleteModel);
}
