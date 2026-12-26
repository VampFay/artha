// Tax engine: FY 2024-25 & FY 2025-26 Indian income tax slabs + regime comparison + score
// Implements: HRA exemption (Section 10(13A)), Section 87A rebate + marginal relief,
// standard deduction (capped at salary), capital gains in gross income, surcharge on
// high income (strict > thresholds), separate cess calculation, and readiness score.
import { db } from "@/lib/db";

export type TaxSlab = [number, number, number];

export const OLD_SLABS: TaxSlab[] = [
  [0, 250000, 0.0],
  [250000, 500000, 0.05],
  [500000, 1000000, 0.20],
  [1000000, Infinity, 0.30],
];

// Budget 2024 (FY 2024-25) New Regime slabs
export const NEW_SLABS_FY24_25: TaxSlab[] = [
  [0, 300000, 0.0],
  [300000, 700000, 0.05],
  [700000, 1000000, 0.10],
  [1000000, 1200000, 0.15],
  [1200000, 1500000, 0.20],
  [1500000, Infinity, 0.30],
];

// Budget 2025 (FY 2025-26) New Regime slabs
export const NEW_SLABS_FY25_26: TaxSlab[] = [
  [0, 400000, 0.0],
  [400000, 800000, 0.05],
  [800000, 1200000, 0.10],
  [1200000, 1600000, 0.15],
  [1600000, 2000000, 0.20],
  [2000000, 2400000, 0.25],
  [2400000, Infinity, 0.30],
];

export const STD_DED_OLD = 50000;
export const STD_DED_NEW = 75000;
export const CESS_RATE = 0.04;

export const REBATE_87A_OLD_LIMIT = 500000;
export const REBATE_87A_OLD_MAX = 12500;

export const REBATE_87A_NEW_LIMIT_FY24_25 = 700000;
export const REBATE_87A_NEW_MAX_FY24_25 = 25000;

export const REBATE_87A_NEW_LIMIT_FY25_26 = 1200000;
export const REBATE_87A_NEW_MAX_FY25_26 = 60000;

// HRA exemption cities (metro vs non-metro)
const METRO_CITIES = [
  "mumbai",
  "delhi",
  "kolkata",
  "chennai",
  "bengaluru",
  "bangalore",
  "hyderabad",
  "pune",
];

/**
 * Determine start year of an Indian FY string (e.g. "2025-26" -> 2025, "2024-25" -> 2024).
 */
export function parseFinancialYearStart(fy: string): number {
  const match = String(fy || "").match(/^(\d{4})/);
  return match ? Number(match[1]) : 2024;
}

/**
 * Return slabs, rebate limit, max rebate, and standard deduction for the New Regime
 * based on financial year.
 */
export function getNewRegimeConfig(fy: string = "2024-25") {
  const startYear = parseFinancialYearStart(fy);
  if (startYear >= 2025) {
    return {
      slabs: NEW_SLABS_FY25_26,
      rebateLimit: REBATE_87A_NEW_LIMIT_FY25_26,
      maxRebate: REBATE_87A_NEW_MAX_FY25_26,
      standardDeduction: STD_DED_NEW,
    };
  }
  return {
    slabs: NEW_SLABS_FY24_25,
    rebateLimit: REBATE_87A_NEW_LIMIT_FY24_25,
    maxRebate: REBATE_87A_NEW_MAX_FY24_25,
    standardDeduction: STD_DED_NEW,
  };
}

/**
 * Compute HRA exemption under Section 10(13A).
 * Exemption = minimum of:
 *   1. Actual HRA received
 *   2. 50% of basic salary (metro) / 40% (non-metro)
 *   3. Rent paid - 10% of basic salary
 */
export function computeHraExemption(
  hraReceived: number,
  basicSalary: number,
  rentPaid: number,
  city: string = ""
): number {
  if (hraReceived <= 0 || basicSalary <= 0) return 0;

  const isMetro = METRO_CITIES.some((m) => city.toLowerCase().includes(m));
  const pctOfSalary = isMetro ? 0.50 : 0.40;
  const component2 = basicSalary * pctOfSalary;
  const component3 = Math.max(0, rentPaid - basicSalary * 0.10);

  return Math.min(hraReceived, component2, component3);
}

/**
 * Compute surcharge on income tax (strict `>` thresholds per Indian Income Tax Act).
 *   > ₹50L - ₹1Cr: 10%
 *   > ₹1Cr - ₹2Cr: 15%
 *   > ₹2Cr - ₹5Cr: 25%
 *   > ₹5Cr:        37% (Old Regime) / 25% capped (New Regime)
 */
export function computeSurcharge(
  taxableIncome: number,
  tax: number,
  regime: "old" | "new"
): number {
  if (tax <= 0 || taxableIncome <= 5_000_000) return 0;
  let rate = 0;
  if (taxableIncome > 50_000_000) rate = regime === "old" ? 0.37 : 0.25;
  else if (taxableIncome > 20_000_000) rate = 0.25;
  else if (taxableIncome > 10_000_000) rate = 0.15;
  else if (taxableIncome > 5_000_000) rate = 0.10;
  return Math.round(tax * rate);
}

/**
 * Apply progressive tax slabs to taxable income.
 */
export function applySlabs(taxable: number, slabs: TaxSlab[]): number {
  if (taxable <= 0) return 0;
  let tax = 0;
  for (const [lo, hi, rate] of slabs) {
    if (taxable <= lo) break;
    const amount = Math.min(taxable, hi) - lo;
    tax += amount * rate;
  }
  return Math.round(tax);
}

/**
 * Apply Section 87A rebate and (for the New Regime) statutory marginal relief.
 * - Old Regime: taxable <= ₹5L -> rebate up to ₹12,500
 * - New Regime (FY 2024-25): taxable <= ₹7L -> rebate up to ₹25,000;
 *   above ₹7L, tax capped at (taxable - ₹7L)
 * - New Regime (FY 2025-26): taxable <= ₹12L -> rebate up to ₹60,000;
 *   above ₹12L, tax capped at (taxable - ₹12L)
 */
export function applyRebate87A(
  taxable: number,
  slabTax: number,
  regime: "old" | "new",
  fy: string = "2024-25"
): number {
  if (slabTax <= 0 || taxable <= 0) return 0;

  if (regime === "old") {
    if (taxable <= REBATE_87A_OLD_LIMIT) {
      return Math.max(0, slabTax - REBATE_87A_OLD_MAX);
    }
    return slabTax;
  }

  const { rebateLimit, maxRebate } = getNewRegimeConfig(fy);
  if (taxable <= rebateLimit) {
    return Math.max(0, slabTax - maxRebate);
  }

  // Marginal relief under Section 87A(b) for New Regime
  const excessIncome = taxable - rebateLimit;
  return Math.min(slabTax, Math.round(excessIncome));
}

export interface RegimeTaxBreakdown {
  gross_income: number;
  standard_deduction: number;
  total_deductions: number;
  taxable_income: number;
  tax_before_cess: number;
  surcharge: number;
  cess: number;
  total_tax: number;
}

/**
 * Compute full tax breakdown for a single regime and financial year.
 */
export function computeRegimeTax(params: {
  gross: number;
  salary: number;
  deductions: number;
  hraExemption: number;
  regime: "old" | "new";
  fy?: string;
}): RegimeTaxBreakdown {
  const fy = params.fy || "2024-25";
  const isOld = params.regime === "old";
  const newConfig = getNewRegimeConfig(fy);
  const stdDedMax = isOld ? STD_DED_OLD : newConfig.standardDeduction;
  const standardDeduction = Math.min(Math.max(0, params.salary), stdDedMax);

  const taxableIncome = isOld
    ? Math.max(0, params.gross - params.deductions - standardDeduction - params.hraExemption)
    : Math.max(0, params.gross - standardDeduction);

  const slabs = isOld ? OLD_SLABS : newConfig.slabs;
  const slabTax = applySlabs(taxableIncome, slabs);
  const taxAfterRebate = applyRebate87A(taxableIncome, slabTax, params.regime, fy);
  const surcharge = computeSurcharge(taxableIncome, taxAfterRebate, params.regime);
  const cess = Math.round((taxAfterRebate + surcharge) * CESS_RATE);
  const totalTax = taxAfterRebate + surcharge + cess;

  return {
    gross_income: params.gross,
    standard_deduction: standardDeduction,
    total_deductions: isOld ? params.deductions + standardDeduction : standardDeduction,
    taxable_income: taxableIncome,
    tax_before_cess: taxAfterRebate,
    surcharge,
    cess,
    total_tax: totalTax,
  };
}

export async function computeTaxSummary(userId: string, fy: string) {
  const incomes = await db.income.findMany({
    where: { userId, financialYear: fy, verified: true },
    select: { incomeType: true, amount: true },
  });
  const deductions = await db.deduction.findMany({
    where: { userId, financialYear: fy, verified: true },
    select: { deductionType: true, amount: true },
  });
  const documents = await db.document.findMany({
    where: { userId },
    select: { documentType: true, detectedDocType: true },
  });

  const salary = incomes.filter((i) => i.incomeType === "salary").reduce((s, i) => s + i.amount, 0);
  const interest = incomes.filter((i) => i.incomeType === "interest").reduce((s, i) => s + i.amount, 0);
  const rental = incomes.filter((i) => i.incomeType === "rental").reduce((s, i) => s + i.amount, 0);
  const capitalGains = incomes
    .filter((i) => i.incomeType === "capital_gains" || i.incomeType === "ltcg" || i.incomeType === "stcg")
    .reduce((s, i) => s + i.amount, 0);
  const other = incomes.filter((i) => i.incomeType === "other").reduce((s, i) => s + i.amount, 0);
  const gross = salary + interest + rental + capitalGains + other;

  // Build deduction map
  const dedMap: Record<string, any> = {};
  for (const d of deductions) dedMap[d.deductionType] = (dedMap[d.deductionType] || 0) + d.amount;

  // Extract HRA components for exemption calculation
  const hraReceived = Number(dedMap["HRA"] || 0);
  const basicSalary = Number(dedMap["BasicSalary"] || salary * 0.5);
  const rentPaid = Number(dedMap["RentPaid"] || 0);
  const userCity = String(dedMap["City"] || "");

  // Compute HRA exemption under Section 10(13A)
  const hraExemption = computeHraExemption(hraReceived, basicSalary, rentPaid, userCity);

  // Caps — HRA exemption handled separately above
  const caps: Record<string, number> = {
    "80C": 150000,
    "80D": 50000,
    "80G": 100000,
    HomeLoanInterest: 200000,
    "80E": 0,
    "80TTA": 10000,
    "80CCD(1B)": 50000,
    "80EE": 0,
    "80EEA": 0,
  };
  const cappedDed: Record<string, number> = {};
  let totalDed = 0;
  for (const [k, v] of Object.entries(dedMap)) {
    if (k === "HRA") {
      cappedDed[k] = hraExemption;
      continue;
    }
    if (k === "BasicSalary" || k === "RentPaid" || k === "City") continue;
    const cap = caps[k] ?? 0;
    const val = cap === 0 ? v : Math.min(v, cap);
    cappedDed[k] = val;
    totalDed += val;
  }

  const oldRegime = computeRegimeTax({
    gross,
    salary,
    deductions: totalDed,
    hraExemption,
    regime: "old",
    fy,
  });
  const newRegime = computeRegimeTax({
    gross,
    salary,
    deductions: 0,
    hraExemption: 0,
    regime: "new",
    fy,
  });

  const recommended = newRegime.total_tax < oldRegime.total_tax ? "new" : "old";
  const savings = Math.abs(oldRegime.total_tax - newRegime.total_tax);

  // Missing docs
  const docTypes = new Set<string>();
  documents.forEach((d) => {
    docTypes.add(d.documentType);
    if (d.detectedDocType) docTypes.add(d.detectedDocType);
  });
  const missing: any[] = [];
  if (salary > 0 && !docTypes.has("form16")) {
    missing.push({ doc_type: "form16", reason: "Salary detected but Form 16 missing.", severity: "high" });
  }
  if ("HRA" in dedMap && !docTypes.has("rent_receipt")) {
    missing.push({ doc_type: "rent_receipt", reason: "HRA claimed but no rent receipt.", severity: "high" });
  }
  if ("80D" in dedMap && !docTypes.has("insurance_receipt")) {
    missing.push({ doc_type: "insurance_receipt", reason: "80D claimed but no insurance receipt.", severity: "medium" });
  }

  // Score — all 4 components computed from real data
  const docScore = Math.max(0, 40 - 10 * missing.length);

  const [totalFields, verifiedCount] = await Promise.all([
    db.extractedField.count({ where: { document: { userId } } }),
    db.extractedField.count({ where: { document: { userId }, verifiedByUser: true } }),
  ]);
  const verifyScore = totalFields > 0 ? Math.round((verifiedCount / totalFields) * 25) : 0;

  let consistencyScore = 0;
  const salaryDocs = documents.filter(
    (d) =>
      d.documentType === "salary_slip" ||
      d.detectedDocType === "salary_slip" ||
      d.documentType === "form16" ||
      d.detectedDocType === "form16"
  );
  if (salaryDocs.length === 0) {
    consistencyScore = 10;
  } else if (salaryDocs.length === 1) {
    consistencyScore = 15;
  } else {
    consistencyScore = salary > 0 ? 20 : 10;
  }

  const deductionDocMap: Record<string, string[]> = {
    "80C": ["insurance_receipt", "investment_statement"],
    "80D": ["insurance_receipt"],
    HomeLoanInterest: ["loan_certificate"],
    HRA: ["rent_receipt"],
    "80E": ["loan_certificate"],
  };
  let supportedDeductions = 0;
  let deductionScore = 0;
  const claimedDeductionTypes = Object.keys(dedMap);
  if (claimedDeductionTypes.length === 0) {
    deductionScore = 15;
  } else {
    for (const dedType of claimedDeductionTypes) {
      const requiredDocs = deductionDocMap[dedType] || [];
      const hasProof = requiredDocs.some((docType) => docTypes.has(docType));
      if (hasProof || requiredDocs.length === 0) supportedDeductions++;
    }
    deductionScore = Math.round((supportedDeductions / claimedDeductionTypes.length) * 15);
  }
  const score = Math.min(100, Math.max(0, docScore + verifyScore + consistencyScore + deductionScore));

  // Cache with atomic upsert to prevent concurrency race conditions
  await db.taxEstimation.upsert({
    where: { userId_financialYear: { userId, financialYear: fy } },
    update: {
      grossIncome: gross,
      totalDeductions: totalDed,
      taxableIncomeOldRegime: oldRegime.taxable_income,
      taxableIncomeNewRegime: newRegime.taxable_income,
      estimatedTaxOldRegime: oldRegime.total_tax,
      estimatedTaxNewRegime: newRegime.total_tax,
      recommendedRegime: recommended,
      computedAt: new Date(),
    },
    create: {
      userId,
      financialYear: fy,
      grossIncome: gross,
      totalDeductions: totalDed,
      taxableIncomeOldRegime: oldRegime.taxable_income,
      taxableIncomeNewRegime: newRegime.taxable_income,
      estimatedTaxOldRegime: oldRegime.total_tax,
      estimatedTaxNewRegime: newRegime.total_tax,
      recommendedRegime: recommended,
    },
  });

  return {
    financial_year: fy,
    score: {
      score,
      breakdown: {
        document_completeness: docScore,
        data_verification: verifyScore,
        income_consistency: consistencyScore,
        deduction_proof: deductionScore,
      },
    },
    income_summary: { salary, interest, rental, capital_gains: capitalGains, other, gross },
    deduction_summary: cappedDed,
    regime_comparison: {
      old_regime: oldRegime,
      new_regime: newRegime,
      recommended_regime: recommended,
      savings_amount: savings,
    },
    missing_documents: missing,
    mismatches: [],
    fields_verified_pct: totalFields > 0 ? Number((verifiedCount / totalFields).toFixed(2)) : 1.0,
    computed_at: new Date().toISOString(),
  };
}
