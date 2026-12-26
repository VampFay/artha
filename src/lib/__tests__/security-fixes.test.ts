/**
 * Regression tests for P0/P1 security and parser fixes.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { promises as fs } from "fs";
import os from "os";
import path from "path";
import { NextRequest, NextResponse } from "next/server";

const mockFindUser = vi.fn();
const mockFindUserRole = vi.fn();
const mockCreateUser = vi.fn();
const mockCreateUserRole = vi.fn();

vi.mock("@/lib/db", () => ({
  db: {
    user: {
      findUnique: (...args: unknown[]) => mockFindUser(...args),
      create: (...args: unknown[]) => mockCreateUser(...args),
    },
    userRole: {
      findUnique: (...args: unknown[]) => mockFindUserRole(...args),
      create: (...args: unknown[]) => mockCreateUserRole(...args),
    },
  },
}));

// Mock jose for OIDC nonce verification tests
const mockJwtVerify = vi.fn();
vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => vi.fn()),
  jwtVerify: (...args: unknown[]) => mockJwtVerify(...args),
}));

import { LocalFileStore } from "@/lib/storage/local-store";
import { assertSafeOutboundUrl, UnsafeUrlError } from "@/lib/security/url-safety";
import { validateSamlResponse, parseSamlResponse, SamlValidationError } from "@/lib/security/saml";
import { verifyIdToken, provisionOidcUser } from "@/lib/security/oidc";
import { getKmsProvider, resetKmsProviderForTests } from "@/lib/security/kms";
import { hasPermission } from "@/lib/security/rbac";
import { hashRequestBody } from "@/lib/security/audit-chain";
import { verifyMtls, withMtls } from "@/lib/security/mtls";
import { detectBankFormat, parseTransactions } from "@/lib/parsers/bank-statement";

describe("LocalFileStore path traversal & symlink escape", () => {
  let tmpRoot: string;
  let storeDir: string;
  let outsideFile: string;
  let store: LocalFileStore;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "artha-store-test-"));
    storeDir = path.join(tmpRoot, "uploads");
    outsideFile = path.join(tmpRoot, "secret.txt");
    await fs.mkdir(storeDir, { recursive: true });
    await fs.writeFile(outsideFile, "top-secret");
    store = new LocalFileStore(storeDir);
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it("saves, reads, checks existence, and deletes valid relative keys", async () => {
    await store.save("user1/doc.txt", Buffer.from("hello"), "text/plain");
    expect(await store.exists("user1/doc.txt")).toBe(true);
    expect((await store.read("user1/doc.txt")).toString()).toBe("hello");
    expect(await store.getSignedUrl("user1/doc.txt")).toBe("/uploads/user1/doc.txt");
    expect(await store.delete("user1/doc.txt")).toBe(true);
    expect(await store.exists("user1/doc.txt")).toBe(false);
  });

  it("rejects ../ traversal, absolute paths, and null bytes", async () => {
    const badKeys = ["../secret.txt", "a/../../secret.txt", "/etc/passwd", "foo\0bar.txt", "C:\\Windows\\win.ini"];
    for (const key of badKeys) {
      await expect(store.save(key, Buffer.from("x"), "text/plain")).rejects.toThrow();
      await expect(store.read(key)).rejects.toThrow();
      await expect(store.delete(key)).rejects.toThrow();
      await expect(store.exists(key)).rejects.toThrow();
      await expect(store.getSignedUrl(key)).rejects.toThrow();
    }
  });

  it("rejects symlink escaping outside baseDir", async () => {
    const linkPath = path.join(storeDir, "evil-link.txt");
    await fs.symlink(outsideFile, linkPath);
    await expect(store.read("evil-link.txt")).rejects.toThrow(/symlink escape/i);
    await expect(store.save("evil-link.txt", Buffer.from("overwrite"), "text/plain")).rejects.toThrow(/symlink escape/i);
    await expect(store.delete("evil-link.txt")).rejects.toThrow(/symlink escape/i);
  });
});

describe("assertSafeOutboundUrl (SSRF guard)", () => {
  it("allows valid public HTTPS URLs", () => {
    expect(assertSafeOutboundUrl("https://hooks.example.com/webhook").hostname).toBe("hooks.example.com");
    expect(assertSafeOutboundUrl("https://login.microsoftonline.com/common/v2.0").protocol).toBe("https:");
  });

  it("blocks non-HTTPS, credentials, localhost, private/metadata/CGNAT/IPv6-mapped IPs", () => {
    const blocked = [
      "http://example.com/hook",
      "ftp://example.com/file",
      "https://user:pass@example.com/hook",
      "https://localhost/hook",
      "https://api.internal/hook",
      "https://127.0.0.1/hook",
      "https://10.0.0.1/hook",
      "https://172.16.0.1/hook",
      "https://192.168.1.1/hook",
      "https://169.254.169.254/latest/meta-data/",
      "https://100.64.0.1/hook",
      "https://0.0.0.0/hook",
      "https://[::1]/hook",
      "https://[fc00::1]/hook",
      "https://[fe80::1]/hook",
      "https://[::ffff:127.0.0.1]/hook",
      "https://[::ffff:169.254.169.254]/hook",
      "https://[::ffff:7f00:1]/hook",
    ];
    for (const url of blocked) {
      expect(() => assertSafeOutboundUrl(url), `expected ${url} to be blocked`).toThrow(UnsafeUrlError);
    }
  });
});

describe("SAML fail-closed validation", () => {
  it("rejects XXE declarations and missing IdP certificate", () => {
    const xxe = Buffer.from('<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><samlp:Response/>').toString("base64");
    expect(() => validateSamlResponse(xxe)).toThrow(SamlValidationError);

    const basic = Buffer.from("<samlp:Response><saml:Assertion/></samlp:Response>").toString("base64");
    expect(() => parseSamlResponse(basic)).toThrow(SamlValidationError);
    try {
      validateSamlResponse(basic);
    } catch (err: any) {
      expect(err.statusCode).toBe(501);
      expect(err.code).toBe("SAML_NOT_CONFIGURED");
    }
  });
});

describe("OIDC nonce & cross-tenant takeover protections", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects ID tokens missing a nonce claim", async () => {
    mockJwtVerify.mockResolvedValueOnce({ payload: { sub: "s1", email: "a@b.com" } });
    await expect(
      verifyIdToken({
        idToken: "fake.jwt.token",
        issuer: "https://idp.example.com",
        clientId: "cid",
        nonce: "expected-nonce",
        jwksUri: "https://idp.example.com/.well-known/jwks.json",
      })
    ).rejects.toThrow(/missing nonce/i);
  });

  it("rejects ID tokens with mismatched nonce", async () => {
    mockJwtVerify.mockResolvedValueOnce({ payload: { sub: "s1", nonce: "wrong-nonce" } });
    await expect(
      verifyIdToken({
        idToken: "fake.jwt.token",
        issuer: "https://idp.example.com",
        clientId: "cid",
        nonce: "expected-nonce",
        jwksUri: "https://idp.example.com/.well-known/jwks.json",
      })
    ).rejects.toThrow(/nonce mismatch/i);
  });

  it("accepts ID tokens with matching nonce", async () => {
    mockJwtVerify.mockResolvedValueOnce({ payload: { sub: "s1", nonce: "expected-nonce" } });
    const res = await verifyIdToken({
      idToken: "fake.jwt.token",
      issuer: "https://idp.example.com",
      clientId: "cid",
      nonce: "expected-nonce",
      jwksUri: "https://idp.example.com/.well-known/jwks.json",
    });
    expect(res.payload.sub).toBe("s1");
  });

  it("refuses unverified email, mismatched id_token email, and cross-tenant linking", async () => {
    await expect(
      provisionOidcUser("tenant-a", { sub: "1", email: "u@example.com", email_verified: false })
    ).rejects.toThrow(/verified/i);

    await expect(
      provisionOidcUser(
        "tenant-a",
        { sub: "1", email: "victim@example.com", email_verified: true },
        undefined,
        { sub: "1", email: "attacker@example.com", email_verified: true }
      )
    ).rejects.toThrow(/mismatch/i);

    mockFindUser.mockResolvedValueOnce({ id: "u-existing", email: "ceo@bank.com", tenantId: "tenant-other" });
    await expect(
      provisionOidcUser("tenant-attacker", { sub: "1", email: "ceo@bank.com", email_verified: true })
    ).rejects.toThrow(/cross-tenant/i);
  });
});

describe("KMS fail-closed & HMAC signing", () => {
  const origBackend = process.env.KMS_BACKEND;

  afterEach(() => {
    vi.unstubAllEnvs();
    if (origBackend === undefined) delete process.env.KMS_BACKEND;
    else process.env.KMS_BACKEND = origBackend;
    resetKmsProviderForTests();
  });

  it("signs and verifies using HMAC-SHA256 in dev local provider", async () => {
    vi.stubEnv("NODE_ENV", "test");
    delete process.env.KMS_BACKEND;
    resetKmsProviderForTests();
    const kms = getKmsProvider();
    const data = Buffer.from("audit-head");
    const sig = await kms.sign("local-master-v2", data);
    expect(await kms.verify("local-master-v2", data, sig)).toBe(true);
    expect(await kms.verify("local-master-v2", Buffer.from("tampered"), sig)).toBe(false);
  });

  it("fails closed in production when KMS_BACKEND is unset or local, and always for hsm", () => {
    vi.stubEnv("NODE_ENV", "production");
    delete process.env.KMS_BACKEND;
    resetKmsProviderForTests();
    expect(() => getKmsProvider()).toThrow(/KMS_BACKEND/i);

    process.env.KMS_BACKEND = "hsm";
    resetKmsProviderForTests();
    expect(() => getKmsProvider()).toThrow(/HSM/i);
  });
});

describe("RBAC resource:admin implication", () => {
  it("grants read/write/delete/export when user holds resource:admin", () => {
    const ctx = {
      userId: "u1",
      tenantId: "t1",
      actorType: "user" as const,
      actorId: "u1",
      permissions: new Set(["documents:admin"]),
    };
    expect(hasPermission(ctx, "documents", "read")).toBe(true);
    expect(hasPermission(ctx, "documents", "write")).toBe(true);
    expect(hasPermission(ctx, "documents", "delete")).toBe(true);
    expect(hasPermission(ctx, "documents", "export")).toBe(true);
    expect(hasPermission(ctx, "documents", "admin")).toBe(true);
    expect(hasPermission(ctx, "tax", "read")).toBe(false);
  });
});

describe("Audit chain recursive canonical JSON hashing", () => {
  it("produces identical hashes regardless of nested key order", () => {
    const a = { z: 1, a: { d: 4, c: [1, { y: 2, x: 3 }] } };
    const b = { a: { c: [1, { x: 3, y: 2 }], d: 4 }, z: 1 };
    expect(hashRequestBody(a)).toBe(hashRequestBody(b));
  });
});

describe("mTLS fail-closed verification", () => {
  it("rejects when MTLS_ENABLED=true and CA cert missing, even without x-internal header", async () => {
    vi.resetModules();
    process.env.MTLS_ENABLED = "true";
    delete process.env.MTLS_CA_CERT_PATH;
    const mod = await import("@/lib/security/mtls");
    const req = new NextRequest("https://artha.ai/api/internal", {
      headers: { "x-amzn-mtls-clientcert": Buffer.from("invalid").toString("base64") },
    });
    expect(mod.verifyMtls(req).valid).toBe(false);
    const wrapped = mod.withMtls(async () => NextResponse.json({ ok: true }));
    const res = await wrapped(req);
    expect(res.status).toBe(403);
    delete process.env.MTLS_ENABLED;
  });
});

describe("Bank statement parser", () => {
  it("distinguishes Axis, Kotak, HDFC, ICICI, and SBI headers", () => {
    expect(detectBankFormat(["Date", "Narration", "Withdrawal Amt", "Deposit Amt", "Balance"])).toBe("axis");
    expect(detectBankFormat(["Date", "Narration", "Withdrawal", "Deposit", "Balance"])).toBe("kotak");
    expect(detectBankFormat(["Date", "Narration", "Withdrawal Amt.", "Deposit Amt.", "Closing Balance"])).toBe("hdfc");
    expect(detectBankFormat(["Transaction Date", "Description", "Debit", "Credit", "Balance"])).toBe("icici");
    expect(detectBankFormat(["Txn Date", "Description", "Debit", "Credit", "Balance"])).toBe("sbi");
  });

  it("emits both debit and credit transactions when both columns are positive", () => {
    const headers = ["Transaction Date", "Description", "Debit", "Credit", "Balance"];
    const rows = [
      {
        "Transaction Date": "01/04/2025",
        Description: "Settlement",
        Debit: "500",
        Credit: "1200",
        Balance: "700",
      },
    ];
    const txns = parseTransactions(rows, headers);
    expect(txns).toHaveLength(2);
    expect(txns.map((t) => ({ type: t.type, amount: t.amount }))).toEqual([
      { type: "debit", amount: 500 },
      { type: "credit", amount: 1200 },
    ]);
  });
});
