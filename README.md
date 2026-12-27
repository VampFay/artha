# Artha AI — Wealth Intelligence & Indian Tax Platform

[![CI/CD](https://github.com/VampFay/artha/actions/workflows/ci.yml/badge.svg)](https://github.com/VampFay/artha/actions/workflows/ci.yml)
[![Security](https://github.com/VampFay/artha/actions/workflows/security.yml/badge.svg)](https://github.com/VampFay/artha/actions/workflows/security.yml)
[![Next.js](https://img.shields.io/badge/Next.js-16.3.8-black?logo=next.js)](https://nextjs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue?logo=typescript)](https://www.typescriptlang.org)
[![Prisma](https://img.shields.io/badge/Prisma-6.x-teal?logo=prisma)](https://www.prisma.io)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-4.x-cyan?logo=tailwindcss)](https://tailwindcss.com)
[![Tests](https://img.shields.io/badge/Tests-401%20Passing-brightgreen?logo=vitest)](https://vitest.dev)
[![Security](https://img.shields.io/badge/Security-AES--256--GCM-gold)](https://owasp.org)
[![License](https://img.shields.io/badge/License-Proprietary-red.svg)](#-proprietary-intellectual-property)

Privacy-first wealth intelligence and Indian tax-readiness platform featuring local statement intelligence, dual-regime tax optimization, reducing-balance liability amortization, portfolio analytics, and CA-ready compliance reporting.

> **Why *Artha* (अर्थ)?** In Sanskrit, *Artha* means wealth, economic prosperity, and purposeful stewardship—one of the four *Puruṣārthas* and the root of *Arthaśāstra*.

---

## ⚡ Instant Boot & Lifecycle Control

Artha AI includes a zero-dependency, unified lifecycle controller ([`system.sh`](./system.sh)):

```bash
# 🚀 Boot up entire system (auto-configures env, syncs DB, spawns web + workers, verifies health)
./system.sh start
# or via package manager:
bun run up

# 🛑 Clean-kill all services and instantly release network ports
./system.sh stop
# or:
bun run down

# 📊 Check live system health, active PIDs, port, and memory
./system.sh status
# or:
bun run sys:status

# 🔄 Clean stop followed by a complete fresh reboot
./system.sh restart

# 📜 Tail live application logs
./system.sh logs
```

---

## 🚀 Manual Quick Start

### Prerequisites
- [Bun](https://bun.sh) v1.1+ (recommended) or Node.js v20+
- SQLite (local development) or PostgreSQL (production)

```bash
# 1. Clone the repository
git clone https://github.com/VampFay/artha.git
cd artha

# 2. Install dependencies
bun install

# 3. Configure environment
cp .env.example .env.local
# (system.sh can also generate secure 256-bit cryptographic keys automatically)

# 4. Synchronize database schema
bun run db:push

# 5. Seed initial demonstration data
bun run scripts/seed-accounts.ts

# 6. Run test suite (401 tests across 13 test suites)
bun test

# 7. Launch development server
bun run dev
```

---

## 🏗️ System Architecture

```
┌────────────────────────────────────────────────────────────────────────┐
│                          Client Layer (Browser)                        │
│   ┌──────────────────────┐         ┌───────────────────────────────┐   │
│   │ LoginScreen          │         │ AppShell (Modern Dark SPA)    │   │
│   │ • 60fps Canvas Mesh  │         │ • Sidebar Navigation          │   │
│   │ • Michroma Sans      │         │ • Realtime Financial Ticker   │   │
│   │ • DPDP Consent Gate  │         │ • 14 Dynamic Modular Views    │   │
│   └──────────────────────┘         └───────────────────────────────┘   │
└────────────────────────────────────┬───────────────────────────────────┘
                                     │ HTTPS (JWT Bearer + Silent Rotation)
                                     │ WebSockets (Authenticated Rooms)
┌────────────────────────────────────▼───────────────────────────────────┐
│                       Application & API Gateway                        │
│   ┌─────────────────────┐ ┌────────────────────┐ ┌─────────────────┐   │
│   │ Authentication      │ │ Tax Engine         │ │ Finance Engine  │   │
│   │ • Pre-bcrypt limits │ │ • Budget 2024-25   │ │ • 17 Categories │   │
│   │ • JWT + AES tokens  │ │ • Old/New Slabs    │ │ • Savings rate  │   │
│   │ • Account Lockout   │ │ • §87A & Surcharge │ │ • D/I ratio     │   │
│   └─────────────────────┘ └────────────────────┘ └─────────────────┘   │
│   ┌─────────────────────┐ ┌────────────────────┐ ┌─────────────────┐   │
│   │ Document Parser     │ │ Goal Engine        │ │ Liabilities     │   │
│   │ • 5 Indian Banks    │ │ • Compound SIP     │ │ • Amortization  │   │
│   │ • Form 16 / Salary  │ │ • Binary search    │ │ • Prepayment    │   │
│   │ • Field Extraction  │ │ • Shortfall math   │ │ • Interest save │   │
│   └─────────────────────┘ └────────────────────┘ └─────────────────┘   │
│   ┌─────────────────────┐ ┌────────────────────┐ ┌─────────────────┐   │
│   │ Local RAG Embeddings│ │ BullMQ Job Queue   │ │ Realtime Engine │   │
│   │ • MiniLM-L6-v2 ONNX │ │ • Background OCR   │ │ • Socket.IO     │   │
│   │ • Batched Tensors   │ │ • PDF Generation   │ │ • User channels │   │
│   └─────────────────────┘ └────────────────────┘ └─────────────────┘   │
└────────────────────────────────────┬───────────────────────────────────┘
                                     │ Prisma ORM (with Soft-Delete Ext)
┌────────────────────────────────────▼───────────────────────────────────┐
│                      Data & Storage Architecture                       │
│   • PostgreSQL / SQLite: 18 relational models with composite indexes   │
│   • AES-256-GCM Field Encryption: PAN, Aadhaar, account numbers       │
│   • SHA-256 Cryptographic Audit Chain: Immutable compliance trail     │
│   • Storage Abstraction: Local disk filesystem or AWS S3 / Cloudflare  │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 🔒 Enterprise & Bank-Grade Security

- **Field-Level Encryption:** Sensitive financial identifiers (PAN, Aadhaar, Bank Accounts) are encrypted at rest using **AES-256-GCM** with unique per-field initialization vectors (`randomBytes(12)`).
- **Cryptographic Audit Log:** Every sensitive data mutation produces a tamper-evident audit record hashed with `SHA-256` deterministic payload hashing.
- **Pre-Bcrypt Rate Limiting:** High-frequency brute-force protection blocks malicious IPs and email addresses *before* invoking CPU-intensive password hashing functions.
- **Account Lockout Policy:** Automatically locks accounts for 15 minutes after 5 consecutive failed authentication attempts.
- **Content Security Policy (CSP):** Hardened security headers in `next.config.ts` (CSP with `wss:` WebSocket support, HSTS preload, COOP/CORP, and `X-Frame-Options: DENY`).
- **Silent Token Rotation:** Dual-token architecture (15-min Access Tokens + 7-day Refresh Tokens) featuring automatic silent token exchange and revocation.
- **DPDP Act (India) Compliance:** Explicit revocable consent management, purpose-limited data retention, and soft-delete capabilities.

---

## 📊 Core Financial Engines

### 1. Indian Income Tax Engine (FY 2024-25 & FY 2025-26)
- Accurate evaluation of both **Old Tax Regime** and **New Tax Regime** (Union Budget slabs).
- **Section 87A Rebate** automation (full tax rebate up to ₹7,00,000 in New Regime).
- **Standard Deduction** calculation (₹75,000 for New Regime, ₹50,000 for Old Regime).
- High-earner **Surcharge brackets** (10%, 15%, 25%) and **4% Health & Education Cess** applied on `(Tax + Surcharge)`.
- Algorithmic recommendation with side-by-side savings breakdown.

### 2. Liabilities & Reducing-Balance Loan Amortization
- Standard reducing-balance mathematical formula:
  $$\text{Interest Saved} = I_{\text{original}} - I_{\text{prepaid}}$$
- Evaluates tenure reduction vs. monthly EMI reduction for extra principal payments.

### 3. Financial Health & Expense Analytics
- 17-category automated bank transaction classifier with support for **HDFC, ICICI, SBI, Axis, and Kotak Mahindra**.
- Real-time scoring (0–100) based on Savings Rate, Debt-to-Income, Emergency Fund coverage (months), and Subscription overhead.

### 4. Goal Projection & Compound Interest Simulation
- Binary search solver for accurate completion timeline based on monthly SIP and expected IRR.
- Calculates exact monthly contribution required to eliminate projected shortfall by target date.

### 5. Local Hybrid RAG (Vector Search)
- Runs **`all-MiniLM-L6-v2`** (384-dimensional ONNX model) directly on CPU via `@xenova/transformers`.
- Vectorized batch inference for cost-effective, zero-cloud-leakage semantic search over financial documents.

---

## 🧪 Testing & Verification

Artha AI maintains a 100% passing test suite across 401 test scenarios:

```bash
# Run all test suites
bun test

# Run with coverage report
bun run test:coverage

# Run TypeScript strict type verification
bun run typecheck

# Run end-to-end IRL simulation (AI agent & Human workflows)
bun run scripts/irl-agent-and-human-test.ts
```

---

## 📁 Repository Structure

```
artha/
├── src/
│   ├── app/                   # Next.js App Router (Layouts, Pages, 25+ API routes)
│   ├── components/            # UI Components, AppShell, Navigation, Charts
│   ├── lib/                   # Core Financial & Security Engines
│   │   ├── auth.ts            # JWT creation, verification, token rotation
│   │   ├── format.ts          # Resilient Indian currency (₹) and date formatters
│   │   ├── tax-engine.ts      # Indian Income Tax computation & slab logic
│   │   ├── finance-engine.ts  # Health score & transaction classification
│   │   ├── goal-engine.ts     # Amortization & goal projection mathematics
│   │   ├── parsers/           # Bank statement & Form 16 extraction
│   │   ├── rag/               # Vector embeddings & document chunking
│   │   └── security/          # Field encryption, rate-limiting, audit chains
│   └── views/                 # 14 Modular SPA Views (Tax, Goals, Portfolio, etc.)
├── docs/                      # Architecture, scaling, and API documentation
├── prisma/
│   └── schema.prisma          # Relational database schema with 18 models
├── scripts/
│   ├── irl-agent-and-human-test.ts # End-to-end multi-role verification
│   ├── seed-accounts.ts       # Database population for testing
│   └── start-worker.js        # BullMQ background job processor
├── SECURITY.md                # Security controls and vulnerability disclosure policy
├── system.sh                  # One-file system boot up & clean-kill manager
└── Dockerfile                 # Multi-stage production container definition
```

---

## 📚 Documentation

- **[Security Policy](SECURITY.md)** — Coordinated vulnerability reporting via [GitHub Security Advisories](https://github.com/VampFay/artha/security/advisories/new) and implemented security controls
- **[Bank-Grade Implementation Summary](docs/BANK_GRADE_IMPLEMENTATION_SUMMARY.md)** — Enterprise security, compliance, SSO/RBAC, KMS, and infrastructure overview
- **[Production Scaling Plan](docs/PRODUCTION_SCALING_PLAN.md)** — PostgreSQL, S3/R2, Redis, BullMQ, Docker, CI/CD, and observability roadmap
- **[Enterprise API Reference](docs/API_REFERENCE.md)** — `/api/v1/*`, SAML/OIDC SSO, and SCIM 2.0 endpoint specifications
- **Repository:** [https://github.com/VampFay/artha](https://github.com/VampFay/artha)

---

## 🚢 Production Deployment

```bash
# 1. Prepare production environment variables
cp .env.example .env.production

# 2. Build and launch containerized stack (Web + Worker + Postgres + Redis)
docker compose -f docker-compose.prod.yml up -d --build

# 3. Apply database migrations
docker compose -f docker-compose.prod.yml exec web bun run db:push

# 4. Verify deployment health
curl -f http://localhost:3000/api/health
```

---

## ⚖️ Proprietary Intellectual Property & Commercial License

**Copyright © 2026 VampFay. All rights reserved.**

This software, source code, underlying financial algorithms, mathematical optimization routines, and associated documentation are the private proprietary and confidential intellectual property of VampFay.

- **Strictly Proprietary:** Unauthorized copying, duplication, distribution, modification, reverse engineering, decompilation, or commercial exploitation is strictly prohibited without prior written authorization.
- **Trade Secrets:** All financial heuristics, reducing-balance loan prepayment models, tax engine algorithms, and AI data pipelines are protected trade secrets.
- For commercial licensing or enterprise deployment inquiries, contact the author.
