/**
 * WP 2.2 — RAG pipeline tests
 * Verifies: schema quoting, chunking, cosine similarity, parameterized pgvector SQL,
 * real similaritySearch filtering, and RAG context budget on a NON-EMPTY store.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { chunkDocument, estimateTokens, estimateTotalTokens } from "@/lib/rag/chunker";
import { cosineSimilarity } from "@/lib/rag/embeddings";
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL, PGVECTOR_SQL, type DocumentChunk } from "@/lib/rag/schema";

const mockExecuteRawUnsafe = vi.fn();
const mockQueryRawUnsafe = vi.fn();

vi.mock("@/lib/db", () => ({
  db: {
    $executeRawUnsafe: (...args: unknown[]) => mockExecuteRawUnsafe(...args),
    $queryRawUnsafe: (...args: unknown[]) => mockQueryRawUnsafe(...args),
  },
}));

import {
  buildStoreChunksQuery,
  buildSimilaritySearchQuery,
  storeChunks,
  similaritySearch,
  buildRagContext,
  clearMemoryStore,
} from "@/lib/rag/vector-store";

describe("WP 2.2: Hybrid RAG & Vector Storage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearMemoryStore();
  });

  describe("Schema", () => {
    it("uses Xenova/all-MiniLM-L6-v2 (384 dims)", () => {
      expect(EMBEDDING_DIMENSIONS).toBe(384);
      expect(EMBEDDING_MODEL).toContain("MiniLM");
    });

    it("PGVECTOR_SQL creates extension + properly quoted table + indexes", () => {
      expect(PGVECTOR_SQL).toContain("CREATE EXTENSION IF NOT EXISTS vector");
      expect(PGVECTOR_SQL).toContain('"DocumentChunk"');
      expect(PGVECTOR_SQL).toContain('"documentId"');
      expect(PGVECTOR_SQL).toContain('"userId"');
      expect(PGVECTOR_SQL).toContain('"chunkIndex"');
      expect(PGVECTOR_SQL).toContain("vector(384)");
      expect(PGVECTOR_SQL).toContain("idx_doc_chunks_document");
    });
  });

  describe("Parameterized pgvector SQL", () => {
    it("buildStoreChunksQuery uses exact 8-column stride with no overlapping placeholders", () => {
      const now = new Date("2025-01-01T00:00:00Z");
      const chunks: DocumentChunk[] = [
        { id: "c1", documentId: "d1", userId: "u1", chunkIndex: 0, text: "alpha", embedding: [1, 0], metadata: { page: 1 }, createdAt: now },
        { id: "c2", documentId: "d1", userId: "u1", chunkIndex: 1, text: "beta", embedding: [0, 1], createdAt: now },
      ];
      const { sql, params } = buildStoreChunksQuery(chunks);
      expect(sql).toContain("$1, $2, $3, $4, $5, $6::vector, $7::jsonb, $8");
      expect(sql).toContain("$9, $10, $11, $12, $13, $14::vector, $15::jsonb, $16");
      expect(sql).not.toContain("prisma_raw_query_placeholder");
      expect(params).toHaveLength(16);
      expect(params[5]).toBe("[1,0]");
      expect(params[6]).toBe('{"page":1}');
      expect(params[13]).toBe("[0,1]");
      expect(params[14]).toBeNull();
    });

    it("buildSimilaritySearchQuery numbers placeholders dynamically even when userId is omitted", () => {
      const q = buildSimilaritySearchQuery([1, 0, 0], { documentIds: ["d1", "d2"], topK: 4 });
      expect(q.sql).toContain('"documentId" = ANY($2::text[])');
      expect(q.sql).toContain("LIMIT $3");
      expect(q.params).toEqual(["[1,0,0]", ["d1", "d2"], 4]);

      const qBoth = buildSimilaritySearchQuery([1, 0, 0], { userId: "u1", documentIds: ["d1"], topK: 3 });
      expect(qBoth.sql).toContain('"userId" = $2');
      expect(qBoth.sql).toContain('"documentId" = ANY($3::text[])');
      expect(qBoth.sql).toContain("LIMIT $4");
      expect(qBoth.params).toEqual(["[1,0,0]", "u1", ["d1"], 3]);
    });
  });

  describe("chunkDocument", () => {
    it("returns empty array for empty text", () => {
      expect(chunkDocument("")).toEqual([]);
      expect(chunkDocument("   ")).toEqual([]);
    });

    it("returns single chunk for short text", () => {
      const text = "This is a short document.";
      expect(chunkDocument(text)).toEqual([text]);
    });

    it("splits by paragraph boundaries and respects token budget", () => {
      const longText = "word ".repeat(20000);
      const chunks = chunkDocument(longText);
      expect(chunks.length).toBeGreaterThan(1);
      for (const c of chunks) {
        expect(c.length).toBeLessThan(600 * 4);
      }
    });

    it("handles bank statement, tax return, and Form 16 structures", () => {
      expect(chunkDocument("ACCOUNT SUMMARY\nBalance: 100\nTRANSACTIONS\n01-Jan Salary", { documentType: "bank_statement" }).join(" ")).toContain("TRANSACTIONS");
      expect(chunkDocument("1. SALARY\nBasic: 500\n2. CAPITAL GAINS\nSTCG: 10", { documentType: "tax_return" }).join(" ")).toContain("CAPITAL GAINS");
      expect(chunkDocument("PART A\nEmployer\nPART B\nSalary breakdown", { documentType: "form_16" }).join(" ")).toContain("PART B");
    });
  });

  describe("estimateTokens", () => {
    it("estimates ~4 chars per token and sums across chunks", () => {
      expect(estimateTokens("hello world")).toBe(3);
      expect(estimateTokens("")).toBe(0);
      expect(estimateTotalTokens(["hello world", "another chunk here"])).toBeGreaterThan(5);
    });
  });

  describe("cosineSimilarity", () => {
    it("handles identical, orthogonal, opposite, zero, and mismatched vectors", () => {
      expect(cosineSimilarity([1, 0, 0, 0], [1, 0, 0, 0])).toBeCloseTo(1, 5);
      expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 5);
      expect(cosineSimilarity([1, 0], [-1, 0])).toBeCloseTo(-1, 5);
      expect(cosineSimilarity([0, 0, 0], [1, 0, 0])).toBe(0);
      expect(() => cosineSimilarity([1, 2], [1, 2, 3])).toThrow("dimension mismatch");
    });
  });

  describe("Non-empty store search & RAG context budget", () => {
    it("filters by userId, documentIds, minScore and respects maxTokens budget on populated store", async () => {
      // Force dev/test in-memory fallback
      mockExecuteRawUnsafe.mockRejectedValue(new Error("pgvector not installed"));
      mockQueryRawUnsafe.mockRejectedValue(new Error("pgvector not installed"));

      const now = new Date();
      await storeChunks([
        { id: "c1", documentId: "docA", userId: "u1", chunkIndex: 0, text: "A".repeat(400), embedding: [1, 0, 0], createdAt: now },
        { id: "c2", documentId: "docA", userId: "u1", chunkIndex: 1, text: "B".repeat(400), embedding: [0.95, 0.05, 0], createdAt: now },
        { id: "c3", documentId: "docB", userId: "u1", chunkIndex: 0, text: "C".repeat(400), embedding: [0.9, 0.1, 0], createdAt: now },
        { id: "c4", documentId: "docC", userId: "u2", chunkIndex: 0, text: "OTHER_USER", embedding: [1, 0, 0], createdAt: now },
        { id: "c5", documentId: "docA", userId: "u1", chunkIndex: 2, text: "ORTHOGONAL", embedding: [0, 1, 0], createdAt: now },
      ]);

      const filtered = await similaritySearch([1, 0, 0], { userId: "u1", documentIds: ["docA"], topK: 5, minScore: 0.5 });
      expect(filtered.map((r) => r.chunkId)).toEqual(["c1", "c2"]);

      // Budget of 220 tokens fits 2 chunks of 400 chars (100 tokens each), NOT 3 chunks (300 tokens)
      const rag = await buildRagContext([1, 0, 0], { userId: "u1", maxTokens: 220, topK: 5, minScore: 0.5 });
      expect(rag.chunks.map((c) => c.chunkId)).toEqual(["c1", "c2"]);
      expect(rag.context).not.toContain("C".repeat(400));
      expect(rag.context).not.toContain("OTHER_USER");
    });

    it("surfaces DB errors in production instead of silently falling back to memory", async () => {
      vi.stubEnv("NODE_ENV", "production");
      mockExecuteRawUnsafe.mockRejectedValueOnce(new Error("db down"));
      try {
        await expect(
          storeChunks([
            { id: "p1", documentId: "d1", userId: "u1", chunkIndex: 0, text: "hi", embedding: [1, 0], createdAt: new Date() },
          ])
        ).rejects.toThrow("db down");
      } finally {
        vi.unstubAllEnvs();
      }
    });
  });
});
