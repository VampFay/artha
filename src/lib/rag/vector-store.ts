/**
 * Vector store — Postgres + pgvector for production, explicit in-memory fallback for dev/test.
 *
 * WP2.2 — Hybrid RAG & vector storage.
 */
import { db } from "@/lib/db";
import { logger } from "@/lib/logger";
import { cosineSimilarity } from "./embeddings";
import type { DocumentChunk } from "./schema";

export interface SearchResult {
  chunkId: string;
  documentId: string;
  text: string;
  score: number; // 0-1, higher = more similar
  metadata?: Record<string, unknown>;
}

const COLUMNS_PER_CHUNK = 8;

// In-memory fallback for non-production environments without pgvector
const memoryStore = new Map<string, DocumentChunk>();

function formatVectorLiteral(embedding: number[]): string {
  const sanitized = embedding.map((v) => {
    if (typeof v !== "number" || !Number.isFinite(v)) {
      throw new Error("Invalid embedding value: expected finite number");
    }
    return v;
  });
  return `[${sanitized.join(",")}]`;
}

/**
 * Clear the in-memory fallback store (for tests).
 */
export function clearMemoryStore(): void {
  memoryStore.clear();
}

/**
 * Build the parameterized INSERT statement for storing chunks (8 columns per row).
 */
export function buildStoreChunksQuery(chunks: DocumentChunk[]): {
  sql: string;
  params: unknown[];
} {
  const placeholders: string[] = [];
  const params: unknown[] = [];

  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    const base = i * COLUMNS_PER_CHUNK;
    placeholders.push(
      `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}::vector, $${base + 7}::jsonb, $${base + 8})`
    );
    params.push(
      c.id,
      c.documentId,
      c.userId,
      c.chunkIndex,
      c.text,
      formatVectorLiteral(c.embedding),
      c.metadata ? JSON.stringify(c.metadata) : null,
      c.createdAt instanceof Date ? c.createdAt : new Date(c.createdAt)
    );
  }

  const sql = `
    INSERT INTO "DocumentChunk" (id, "documentId", "userId", "chunkIndex", text, embedding, metadata, "createdAt")
    VALUES ${placeholders.join(", ")}
    ON CONFLICT (id) DO UPDATE SET
      text = EXCLUDED.text,
      embedding = EXCLUDED.embedding,
      metadata = EXCLUDED.metadata
  `.trim();

  return { sql, params };
}

/**
 * Build the parameterized SELECT statement for pgvector cosine similarity search.
 */
export function buildSimilaritySearchQuery(
  queryEmbedding: number[],
  options: {
    userId?: string;
    documentIds?: string[];
    topK?: number;
  } = {}
): { sql: string; params: unknown[] } {
  const topK = options.topK ?? 5;
  const params: unknown[] = [formatVectorLiteral(queryEmbedding)];
  const conditions: string[] = [];

  if (options.userId) {
    params.push(options.userId);
    conditions.push(`"userId" = $${params.length}`);
  }
  if (options.documentIds && options.documentIds.length > 0) {
    params.push(options.documentIds);
    conditions.push(`"documentId" = ANY($${params.length}::text[])`);
  }

  params.push(topK);
  const limitParam = `$${params.length}`;
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const sql = `
    SELECT id AS "chunkId", "documentId", text, metadata,
           1 - (embedding <=> $1::vector) AS score
    FROM "DocumentChunk"
    ${whereClause}
    ORDER BY embedding <=> $1::vector
    LIMIT ${limitParam}
  `.trim();

  return { sql, params };
}

/**
 * Store document chunks with their embeddings.
 * In production, DB failures are surfaced loudly instead of silently losing vectors.
 */
export async function storeChunks(chunks: DocumentChunk[]): Promise<void> {
  if (chunks.length === 0) return;

  const { sql, params } = buildStoreChunksQuery(chunks);

  try {
    await db.$executeRawUnsafe(sql, ...params);
  } catch (err: any) {
    if (process.env.NODE_ENV === "production") {
      throw err;
    }
    logger.warn(
      { err: err?.message, chunkCount: chunks.length },
      "pgvector unavailable — storing chunks in dev/test in-memory store"
    );
    for (const chunk of chunks) {
      memoryStore.set(chunk.id, chunk);
    }
  }
}

/**
 * Top-k similarity search for a query embedding.
 * Uses pgvector `<=>` (cosine distance) operator in production,
 * falls back explicitly to in-memory cosine similarity outside production.
 */
export async function similaritySearch(
  queryEmbedding: number[],
  options: {
    userId?: string;
    documentIds?: string[];
    topK?: number;
    minScore?: number;
  } = {}
): Promise<SearchResult[]> {
  const topK = options.topK ?? 5;
  const minScore = options.minScore ?? 0.3;

  const { sql, params } = buildSimilaritySearchQuery(queryEmbedding, {
    userId: options.userId,
    documentIds: options.documentIds,
    topK,
  });

  try {
    const results = await db.$queryRawUnsafe<SearchResult[]>(sql, ...params);
    return results.filter((r) => r.score >= minScore);
  } catch (err: any) {
    if (process.env.NODE_ENV === "production") {
      throw err;
    }
    logger.warn(
      { err: err?.message },
      "pgvector unavailable — searching dev/test in-memory store"
    );
    const all: SearchResult[] = [];
    for (const chunk of memoryStore.values()) {
      if (options.userId && chunk.userId !== options.userId) continue;
      if (options.documentIds && options.documentIds.length > 0 && !options.documentIds.includes(chunk.documentId)) continue;
      const score = cosineSimilarity(queryEmbedding, chunk.embedding);
      if (score >= minScore) {
        all.push({
          chunkId: chunk.id,
          documentId: chunk.documentId,
          text: chunk.text,
          score,
          metadata: chunk.metadata as Record<string, unknown>,
        });
      }
    }
    return all.sort((a, b) => b.score - a.score).slice(0, topK);
  }
}

/**
 * Build the augmented context string for an LLM query.
 * Returns the top-K chunks concatenated, with a token budget.
 */
export async function buildRagContext(
  queryEmbedding: number[],
  options: {
    userId?: string;
    documentIds?: string[];
    topK?: number;
    maxTokens?: number;
    minScore?: number;
  } = {}
): Promise<{ context: string; chunks: SearchResult[] }> {
  const maxTokens = options.maxTokens ?? 2000;
  const results = await similaritySearch(queryEmbedding, {
    userId: options.userId,
    documentIds: options.documentIds,
    topK: options.topK ?? 10,
    minScore: options.minScore,
  });

  let context = "";
  let usedTokens = 0;
  const included: SearchResult[] = [];

  for (const r of results) {
    const chunkTokens = Math.ceil(r.text.length / 4);
    if (usedTokens + chunkTokens > maxTokens) break;
    context += `\n---\n${r.text}\n`;
    usedTokens += chunkTokens;
    included.push(r);
  }

  return { context: context.trim(), chunks: included };
}
