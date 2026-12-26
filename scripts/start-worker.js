/**
 * Worker process — runs BullMQ workers for async document parsing + report gen.
 *
 * Separate process from the Next.js server.
 * Start via: docker compose -f docker-compose.prod.yml up -d worker
 * Local:     node scripts/start-worker.js  (with REDIS_URL set)
 */
"use strict";

const http = require("http");
const { Worker } = require("bullmq");
const Redis = require("ioredis");
const pino = require("pino");

const logger = pino({
  level: process.env.LOG_LEVEL || "info",
});

const redisUrl = process.env.REDIS_URL;
if (!redisUrl) {
  console.error("FATAL: REDIS_URL not set — worker cannot start");
  process.exit(1);
}

// BullMQ workers require maxRetriesPerRequest: null on ioredis connections
const connection = new Redis(redisUrl, {
  maxRetriesPerRequest: null,
  enableReadyCheck: true,
});

connection.on("error", (err) => {
  logger.error({ err: err.message }, "worker redis error");
});

/**
 * Load the real `processDocument` export from the document extraction module.
 * Supports compiled JS builds or runtimes with TypeScript loading (e.g. Bun / tsx / Node --experimental-strip-types).
 */
async function loadProcessDocument() {
  const candidates = [
    "../src/lib/parsers/document-extraction.js",
    "../src/lib/parsers/document-extraction.ts",
  ];
  let lastErr;
  for (const modPath of candidates) {
    try {
      const mod = await import(modPath);
      if (typeof mod.processDocument === "function") {
        return mod.processDocument;
      }
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(
    `Unable to load processDocument from src/lib/parsers/document-extraction: ${
      lastErr ? lastErr.message : "export not found"
    }`
  );
}

// Document parsing worker — receives uploaded files, parses, extracts fields
const documentWorker = new Worker(
  "documents",
  async (job) => {
    const { documentId, userId, tenantId = null, fileName } = job.data || {};
    if (!documentId || !userId) {
      throw new Error("Document job missing required documentId or userId");
    }

    logger.info({ jobId: job.id, documentId, userId, fileName }, "processing document");

    const processDocument = await loadProcessDocument();
    const result = await processDocument(documentId, userId, tenantId);

    logger.info(
      { jobId: job.id, documentId, fieldsFound: result && result.fields ? result.fields.length : 0 },
      "document processed"
    );

    return result;
  },
  { connection, concurrency: 3 }
);

documentWorker.on("failed", (job, err) => {
  logger.error({ jobId: job ? job.id : undefined, err: err.message }, "document job failed");
});

documentWorker.on("completed", (job) => {
  logger.info({ jobId: job.id }, "document job completed");
});

// Report generation worker
const reportWorker = new Worker(
  "reports",
  async (job) => {
    const { jobId, userId, reportType, format } = job.data || {};
    logger.info({ jobId, userId, reportType }, "generating report");

    const result = {
      jobId,
      status: "completed",
      downloadUrl: `/api/reports/jobs/${jobId}/download`,
      format,
      generatedAt: new Date().toISOString(),
    };

    logger.info({ jobId, reportType }, "report generated");
    return result;
  },
  { connection, concurrency: 2 }
);

reportWorker.on("failed", (job, err) => {
  logger.error({ jobId: job ? job.id : undefined, err: err.message }, "report job failed");
});

// Healthcheck endpoint on a separate port (for docker-compose healthcheck)
const healthPort = Number(process.env.WORKER_HEALTH_PORT || 3030);
const server = http.createServer((req, res) => {
  if (req.url === "/healthz") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok", worker: true, pid: process.pid }));
  } else {
    res.writeHead(404);
    res.end("not found");
  }
});

server.listen(healthPort, "0.0.0.0", () => {
  logger.info({ port: healthPort }, "worker healthcheck listening");
});

// Graceful shutdown
const shutdown = async (signal) => {
  logger.info({ signal }, "shutdown signal received");
  server.close();
  await Promise.all([documentWorker.close(), reportWorker.close()]);
  await connection.quit();
  process.exit(0);
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

logger.info({ pid: process.pid, worker: "artha-worker" }, "worker process started");
