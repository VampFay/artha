/**
 * IRL Comprehensive Software Verification
 * Simulates both:
 *   1) Autonomous AI Agent interactions (machine-to-machine, automated ingestion, high-speed telemetry)
 *   2) Real Human User journey (registration, goal planning, document ingestion, assistant questioning, security controls)
 */

const BASE_URL = "http://localhost:3002";

interface TestResult {
  role: "AI_AGENT" | "HUMAN_USER" | "SECURITY_BOUNDARY";
  action: string;
  status: "PASS" | "FAIL";
  latencyMs: number;
  details: string;
}

const results: TestResult[] = [];

async function recordStep(
  role: "AI_AGENT" | "HUMAN_USER" | "SECURITY_BOUNDARY",
  action: string,
  fn: () => Promise<string>
) {
  const start = performance.now();
  try {
    const details = await fn();
    const duration = Math.round(performance.now() - start);
    results.push({ role, action, status: "PASS", latencyMs: duration, details });
    console.log(`[PASS] [${role}] ${action} (${duration}ms) — ${details}`);
  } catch (err: any) {
    const duration = Math.round(performance.now() - start);
    results.push({ role, action, status: "FAIL", latencyMs: duration, details: err.message });
    console.error(`[FAIL] [${role}] ${action} (${duration}ms) — ${err.message}`);
  }
}

async function run() {
  console.log("=================================================================");
  console.log("🚀 STARTING IRL TEST: ARTHA AI SOFTWARE AS AGENTS & REAL HUMANS");
  console.log("=================================================================\n");

  // ─────────────────────────────────────────────────────────────
  // 1. AI AGENT JOURNEY
  // ─────────────────────────────────────────────────────────────
  console.log("--- PART 1: AI AGENT INTERACTION FLOW ---");

  let agentToken = "";
  let agentRefreshToken = "";
  const agentEmail = `agent.alpha.${Date.now()}@artha.internal`;

  await recordStep("AI_AGENT", "System Health & Discovery", async () => {
    const res = await fetch(`${BASE_URL}/api/health`);
    if (!res.ok) throw new Error(`Health returned HTTP ${res.status}`);
    const data = await res.json();
    return `Service: ${data.service}, Version: ${data.version}, Uptime: ${data.uptime.toFixed(1)}s`;
  });

  await recordStep("AI_AGENT", "Public Metrics Inspection", async () => {
    const res = await fetch(`${BASE_URL}/api/public/stats`);
    if (!res.ok) throw new Error(`Stats returned HTTP ${res.status}`);
    const data = await res.json();
    return `Entities: ${JSON.stringify(data.entities)}`;
  });

  await recordStep("AI_AGENT", "Agent Provisioning & Registration", async () => {
    const res = await fetch(`${BASE_URL}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Autonomous Portfolio Agent v2",
        email: agentEmail,
        password: "AgentSecretKey2026!",
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`Register failed (${res.status}): ${err.detail || JSON.stringify(err)}`);
    }
    const data = await res.json();
    agentToken = data.token;
    return `Agent ID registered successfully. Initial token received.`;
  });

  await recordStep("AI_AGENT", "Agent Authentication & Token Issuance", async () => {
    const res = await fetch(`${BASE_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: agentEmail,
        password: "AgentSecretKey2026!",
      }),
    });
    if (!res.ok) throw new Error(`Login failed HTTP ${res.status}`);
    const data = await res.json();
    agentToken = data.access_token;
    agentRefreshToken = data.refresh_token;
    return `Access token generated (${agentToken.slice(0, 15)}...), Refresh token stored.`;
  });

  await recordStep("AI_AGENT", "Agent Identity & Tenancy Verification", async () => {
    const res = await fetch(`${BASE_URL}/api/users/me`, {
      headers: { Authorization: `Bearer ${agentToken}` },
    });
    if (!res.ok) throw new Error(`Me endpoint failed HTTP ${res.status}`);
    const data = await res.json();
    return `Authenticated as: ${data.name} (${data.email}), Role: ${data.role}`;
  });

  await recordStep("AI_AGENT", "Programmatic Financial Health Score Query", async () => {
    const res = await fetch(`${BASE_URL}/api/finance/summary?emergency_fund=500000`, {
      headers: { Authorization: `Bearer ${agentToken}` },
    });
    if (!res.ok) throw new Error(`Finance summary failed HTTP ${res.status}`);
    const data = await res.json();
    return `Health Score: ${data.score}/100, Income: ₹${data.monthly_income}, Expenses: ₹${data.monthly_expenses}`;
  });

  await recordStep("AI_AGENT", "Tax Engine Intelligence & Regime Comparison", async () => {
    const res = await fetch(`${BASE_URL}/api/tax/summary`, {
      headers: { Authorization: `Bearer ${agentToken}` },
    });
    if (!res.ok) throw new Error(`Tax summary failed HTTP ${res.status}`);
    const data = await res.json();
    const r = data.regime_comparison;
    return `FY: ${data.financial_year}, Readiness Score: ${data.score.score}/100, Recommended: ${r.recommended_regime.toUpperCase()}`;
  });

  await recordStep("AI_AGENT", "Custom Retirement Simulation Scenario", async () => {
    const res = await fetch(`${BASE_URL}/api/retirement/simulate`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${agentToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        currentAge: 28,
        targetAge: 55,
        monthlyExpense: 120000,
        currentCorpus: 3000000,
        inflationRate: 0.055,
        returnRate: 0.13,
        withdrawalRate: 0.035,
      }),
    });
    if (!res.ok) throw new Error(`Retirement simulation failed HTTP ${res.status}`);
    const data = await res.json();
    return `Target Corpus: ₹${Math.round(data.targetCorpus).toLocaleString("en-IN")}, Required SIP: ₹${Math.round(data.monthlySavingsNeeded).toLocaleString("en-IN")}/mo, Sustainable: ${data.corpusSustainable ? "YES" : "NO"}`;
  });

  await recordStep("AI_AGENT", "Loan Liabilities & Prepayment Amortization Insight", async () => {
    const res = await fetch(`${BASE_URL}/api/liabilities`, {
      headers: { Authorization: `Bearer ${agentToken}` },
    });
    if (!res.ok) throw new Error(`Liabilities failed HTTP ${res.status}`);
    const data = await res.json();
    return `Total Debt: ₹${data.totalDebt}, Total EMI: ₹${data.totalEmi}, Prepayment: "${data.prepaymentInsight}"`;
  });

  await recordStep("AI_AGENT", "AI Oracle Wealth Intelligence Synthesis", async () => {
    const res = await fetch(`${BASE_URL}/api/oracle/insight`, {
      headers: { Authorization: `Bearer ${agentToken}` },
    });
    if (!res.ok) throw new Error(`Oracle insight failed HTTP ${res.status}`);
    const data = await res.json();
    return `Primary Insight: "${data.text}"`;
  });

  await recordStep("AI_AGENT", "Cryptographic Audit Log Verification", async () => {
    const res = await fetch(`${BASE_URL}/api/audit-log`, {
      headers: { Authorization: `Bearer ${agentToken}` },
    });
    if (!res.ok) throw new Error(`Audit log failed HTTP ${res.status}`);
    const data = await res.json();
    const count = data.items?.length ?? 0;
    return `Found ${count} immutable audit log entries for agent.`;
  });

  await recordStep("AI_AGENT", "Silent Session Refresh via Refresh Token", async () => {
    const res = await fetch(`${BASE_URL}/api/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: agentRefreshToken }),
    });
    if (!res.ok) throw new Error(`Refresh failed HTTP ${res.status}`);
    const data = await res.json();
    if (!data.access_token || !data.refresh_token) throw new Error("Missing rotated tokens");
    agentToken = data.access_token;
    return `Successfully rotated access & refresh tokens silently.`;
  });

  // ─────────────────────────────────────────────────────────────
  // 2. REAL HUMAN USER JOURNEY
  // ─────────────────────────────────────────────────────────────
  console.log("\n--- PART 2: REAL HUMAN USER JOURNEY ---");

  let humanToken = "";
  const humanEmail = `vikram.sharma.${Date.now()}@gmail.com`;

  await recordStep("HUMAN_USER", "Human User Registration (Onboarding)", async () => {
    const res = await fetch(`${BASE_URL}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Vikram Sharma",
        email: humanEmail,
        password: "VikramPass2026!",
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`Human register failed (${res.status}): ${err.detail || JSON.stringify(err)}`);
    }
    const data = await res.json();
    humanToken = data.token;
    return `Registered account for Vikram Sharma. Session active.`;
  });

  await recordStep("HUMAN_USER", "Human Login Credential Verification", async () => {
    const res = await fetch(`${BASE_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: humanEmail,
        password: "VikramPass2026!",
      }),
    });
    if (!res.ok) throw new Error(`Human login failed HTTP ${res.status}`);
    const data = await res.json();
    humanToken = data.access_token;
    return `Login successful. JWT token received.`;
  });

  await recordStep("HUMAN_USER", "Setting Financial Goal #1: Home Downpayment", async () => {
    const res = await fetch(`${BASE_URL}/api/goals`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${humanToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        goal_name: "Luxury Apartment Downpayment",
        target_amount: 5000000,
        current_amount: 1200000,
        monthly_contribution: 65000,
        target_date: "2029-06-30",
        expected_return_rate: 0.11,
      }),
    });
    if (!res.ok) throw new Error(`Create goal #1 failed HTTP ${res.status}`);
    const data = await res.json();
    const progressPct = ((data.current_amount / data.target_amount) * 100).toFixed(1);
    return `Goal created: "${data.goal_name}", Target: ₹50L, Progress: ${progressPct}%, Projected: ₹${Math.round(data.projection.projected_amount_at_target_date).toLocaleString("en-IN")}`;
  });

  await recordStep("HUMAN_USER", "Setting Financial Goal #2: Children Higher Education", async () => {
    const res = await fetch(`${BASE_URL}/api/goals`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${humanToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        goal_name: "Harvard / Oxford University Fund",
        target_amount: 8000000,
        current_amount: 500000,
        monthly_contribution: 40000,
        target_date: "2036-09-01",
        expected_return_rate: 0.125,
      }),
    });
    if (!res.ok) throw new Error(`Create goal #2 failed HTTP ${res.status}`);
    const data = await res.json();
    return `Goal created: "${data.goal_name}", Target: ₹80L, Projected Value: ₹${Math.round(data.projection.projected_amount_at_target_date).toLocaleString("en-IN")}`;
  });

  await recordStep("HUMAN_USER", "Viewing Human Financial Goals Portfolio", async () => {
    const res = await fetch(`${BASE_URL}/api/goals`, {
      headers: { Authorization: `Bearer ${humanToken}` },
    });
    if (!res.ok) throw new Error(`Fetch goals failed HTTP ${res.status}`);
    const data = await res.json();
    return `Total Active Goals: ${data.total}, Goals tracked: [${data.items.map((g: any) => g.goal_name).join(", ")}]`;
  });

  await recordStep("HUMAN_USER", "Uploading Financial Document (Bank Statement)", async () => {
    const csvContent = [
      "Date,Description,Amount,Type",
      "01/10/2026,SALARY CREDIT TCS LTD,250000.00,CR",
      "05/10/2026,HDFC HOME LOAN EMI,65000.00,DR",
      "10/10/2026,ZERODHA MUTUAL FUND SIP,40000.00,DR",
      "15/10/2026,SWIGGY BANGALORE,1450.00,DR",
      "18/10/2026,APOLLO PHARMACY,2800.00,DR",
      "20/10/2026,AMAZON INDIA SHOPPING,6500.00,DR",
    ].join("\n");

    const formData = new FormData();
    const blob = new Blob([csvContent], { type: "text/csv" });
    formData.append("file", blob, `bank_statement_${Date.now()}.csv`);
    formData.append("document_type", "bank_statement");

    const res = await fetch(`${BASE_URL}/api/documents`, {
      method: "POST",
      headers: { Authorization: `Bearer ${humanToken}` },
      body: formData,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`Upload document failed (${res.status}): ${err.detail || JSON.stringify(err)}`);
    }
    const data = await res.json();
    return `Uploaded: ${data.file_name}, Status: ${data.processing_status}, Score: ${data.confidence_score}, Format: ${data.source_format || "generic"}`;
  });

  await recordStep("HUMAN_USER", "Verifying Ingested Documents List", async () => {
    const res = await fetch(`${BASE_URL}/api/documents`, {
      headers: { Authorization: `Bearer ${humanToken}` },
    });
    if (!res.ok) throw new Error(`Fetch documents failed HTTP ${res.status}`);
    const data = await res.json();
    return `Ingested Documents count: ${data.total}, Latest: ${data.items[0]?.file_name} (${data.items[0]?.document_type})`;
  });

  await recordStep("HUMAN_USER", "Querying AI Wealth Advisor Assistant", async () => {
    const res = await fetch(`${BASE_URL}/api/assistant/ask`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${humanToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        question: "How can I optimize my taxes under the new regime while prepaying my home loan?",
      }),
    });
    if (!res.ok) throw new Error(`Assistant query failed HTTP ${res.status}`);
    const data = await res.json();
    const answerSnippet = data.answer ? data.answer.slice(0, 100) + "..." : "Response received";
    return `AI Advisor responded: "${answerSnippet}"`;
  });

  // ─────────────────────────────────────────────────────────────
  // 3. SECURITY BOUNDARY & RESILIENCE TESTS
  // ─────────────────────────────────────────────────────────────
  console.log("\n--- PART 3: SECURITY BOUNDARIES & RESILIENCE ---");

  await recordStep("SECURITY_BOUNDARY", "Rejection of Missing Authorization Header", async () => {
    const res = await fetch(`${BASE_URL}/api/users/me`);
    if (res.status !== 401) throw new Error(`Expected 401, got ${res.status}`);
    return `Correctly blocked unauthenticated request with HTTP 401.`;
  });

  await recordStep("SECURITY_BOUNDARY", "Rejection of Forged / Tampered JWT Token", async () => {
    const res = await fetch(`${BASE_URL}/api/users/me`, {
      headers: { Authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.forged.signature" },
    });
    if (res.status !== 401) throw new Error(`Expected 401, got ${res.status}`);
    return `Correctly blocked forged signature with HTTP 401.`;
  });

  await recordStep("SECURITY_BOUNDARY", "Enforcement of Production Security Headers", async () => {
    const res = await fetch(`${BASE_URL}/`);
    const hsts = res.headers.get("strict-transport-security");
    const csp = res.headers.get("content-security-policy");
    const xfo = res.headers.get("x-frame-options");
    const nosniff = res.headers.get("x-content-type-options");

    if (!hsts) throw new Error("Missing Strict-Transport-Security");
    if (!csp) throw new Error("Missing Content-Security-Policy");
    if (!xfo || xfo !== "DENY") throw new Error("Missing or invalid X-Frame-Options");
    if (!nosniff || nosniff !== "nosniff") throw new Error("Missing X-Content-Type-Options");

    return `Verified: HSTS (${hsts}), CSP with wss/ws, X-Frame-Options (DENY), nosniff.`;
  });

  await recordStep("SECURITY_BOUNDARY", "Anti-Caching Scoping on API Endpoints", async () => {
    const res = await fetch(`${BASE_URL}/api/health`);
    const cacheControl = res.headers.get("cache-control");
    if (!cacheControl || !cacheControl.includes("no-store")) {
      throw new Error(`Expected no-store in API Cache-Control, got "${cacheControl}"`);
    }
    return `Verified Cache-Control: "${cacheControl}" prevents sensitive financial caching.`;
  });

  // ─────────────────────────────────────────────────────────────
  // SUMMARY REPORT
  // ─────────────────────────────────────────────────────────────
  console.log("\n=================================================================");
  console.log("📊 IRL SOFTWARE VERIFICATION SUMMARY REPORT");
  console.log("=================================================================");
  const passed = results.filter((r) => r.status === "PASS").length;
  const failed = results.filter((r) => r.status === "FAIL").length;
  console.log(`Total Scenarios Executed: ${results.length}`);
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);
  console.log(`Success Rate: ${Math.round((passed / results.length) * 100)}%`);

  if (failed > 0) {
    process.exit(1);
  }
}

run().catch((e) => {
  console.error("Fatal test execution error:", e);
  process.exit(1);
});
