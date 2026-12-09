# Security Policy

## Reporting a Vulnerability

We take the security of **Artha** seriously. If you discover a security vulnerability, please report it privately so we can triage and remediate it before any public disclosure.

- **Private Vulnerability Reporting:** Submit a confidential report via [GitHub Security Advisories](https://github.com/VampFay/artha/security/advisories/new).
- **Do NOT** open public GitHub issues, pull requests, or discussions containing exploit details, proof-of-concept payloads, credentials, or sensitive PII.

Please include:
1. A clear description of the vulnerability and affected endpoints, modules, or components.
2. Minimal, reproducible steps or a proof of concept using test accounts/data only.
3. An assessment of potential impact (e.g., tenant isolation bypass, PII exposure, authentication bypass).
4. Any suggested remediation (optional).

For disclosure guidelines, safe harbor, and scope details, see [`legal/bug-bounty/BUG_BOUNTY_PROGRAM.md`](legal/bug-bounty/BUG_BOUNTY_PROGRAM.md) and our incident handling procedures in [`legal/incident-response/INCIDENT_RESPONSE_PLAN.md`](legal/incident-response/INCIDENT_RESPONSE_PLAN.md).

---

## Implemented Security Controls

Artha implements defense-in-depth controls across cryptography, authentication, request handling, and compliance:

- **Field-Level PII Encryption (`src/lib/security/field-encryption.ts`, `src/lib/security/kms.ts`):**
  - Sensitive financial identifiers (PAN, Aadhaar, bank account numbers, IFSC, GSTIN) are encrypted at rest using **AES-256-GCM** envelope encryption (`enc:v1:` prefix) with fresh per-record Data Encryption Keys (DEKs) and 12-byte random IVs (`randomBytes(12)`).
  - Supports pluggable KMS key wrapping (`aws` via AWS KMS, `vault` via HashiCorp Vault Transit, and `local` for development).
- **Tamper-Evident Audit Chain (`src/lib/security/audit-chain.ts`):**
  - Per-tenant append-only `AuditChainEntry` records linked by canonical `SHA-256` hashes (`prevHash` + entry payload + optional request body hash), with `verifyAuditChain()` integrity verification and KMS-signed chain head anchoring (`anchorChainHead()`).
- **Pre-`bcrypt` Anti-DoS Rate Limiting & Account Lockout (`src/lib/security/auth-rate-limit.ts`):**
  - Evaluates IP sliding windows (`10` attempts/min per IP) and hashed-identity sliding windows (`5` attempts/min per email) **before** invoking `bcrypt` password comparison.
  - Triggers a 1-hour IP ban after `20` failed attempts within 15 minutes and a 15-minute account lockout after `5` failed attempts within 15 minutes (Redis-backed with in-memory fallback for local development).
- **Authentication, Session Rotation & Access Control (`src/lib/auth.ts`, `src/lib/security/middleware.ts`, `src/lib/security/rbac.ts`, `src/lib/security/api-keys.ts`):**
  - Dual-token session model: `HS256` JWT access tokens verified against `RevokedToken` and active user records, paired with `30`-day `SHA-256`-hashed refresh tokens featuring single-use rotation (`rotateRefreshToken`) and device-wide revocation (`revokeAllRefreshTokens`).
  - Programmatic `artha_live_*` API keys stored strictly as `SHA-256` hashes with scoped RBAC permissions and optional IP allowlists.
  - Enterprise SSO/provisioning support via SAML 2.0, OIDC, and SCIM 2.0 (`src/lib/security/saml.ts`, `oidc.ts`, `scim.ts`), plus optional ALB-forwarded mTLS header verification (`src/lib/security/mtls.ts`) and `HMAC-SHA256` signed webhooks (`src/lib/security/webhooks.ts`).
- **HTTP Security Headers & Per-Request CSP Nonces (`src/middleware.ts`):**
  - Applies `Strict-Transport-Security` (`max-age=63072000; includeSubDomains; preload`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy`.
  - Generates per-request cryptographic CSP nonces (`x-nonce`) in production, enforces `Cache-Control: no-store` on `/api/*` routes, redirects HTTP to HTTPS in production, and restricts `/api/v1/*` CORS to same-origin or explicitly configured `CORS_ALLOWED_ORIGINS`.
- **DPDP Act Consent & Soft-Delete Controls (`src/lib/db-soft-delete.ts`, `src/lib/compliance/`):**
  - Explicit revocable consent tracking (`UserConsent` / `ConsentRecord`) and Prisma Client Extensions soft-delete filtering (`deletedAt`) across financial/entity models with explicit `hardDelete()` support for verified deletion requests.

---

## Production Deployment Boundaries

- **Development Fallbacks:** The `local` KMS provider (`KMS_BACKEND=local`) and environment-variable secrets backend (`SECRETS_BACKEND=env`) are intended strictly for local development and testing.
- **Production Requirements:** Configure a strong `JWT_SECRET`, enable PostgreSQL, Redis (`REDIS_URL`), and a production KMS/secrets backend (AWS KMS / AWS Secrets Manager or HashiCorp Vault), and verify all items in [`legal/SECURITY_REVIEW_CHECKLIST.md`](legal/SECURITY_REVIEW_CHECKLIST.md) prior to hosting live user data.
