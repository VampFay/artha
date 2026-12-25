import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock db before importing computeTaxSummary
vi.mock("@/lib/db", () => ({
  db: {
    income: { findMany: vi.fn() },
    deduction: { findMany: vi.fn() },
    document: { findMany: vi.fn() },
    extractedField: { count: vi.fn() },
    taxEstimation: { upsert: vi.fn() },
  },
}));

import { db } from "@/lib/db";
import {
  OLD_SLABS,
  NEW_SLABS_FY24_25,
  NEW_SLABS_FY25_26,
  STD_DED_OLD,
  STD_DED_NEW,
  CESS_RATE,
  applySlabs,
  applyRebate87A,
  computeSurcharge,
  computeRegimeTax,
  computeHraExemption,
  computeTaxSummary,
  getNewRegimeConfig,
} from "../tax-engine";

describe("Tax Engine (direct imports from src/lib/tax-engine.ts)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("Slab computation (Old Regime)", () => {
    it("zero tax for income below ₹2.5L", () => {
      expect(applySlabs(200000, OLD_SLABS)).toBe(0);
    });

    it("5% tax for ₹2.5L-5L", () => {
      expect(applySlabs(500000, OLD_SLABS)).toBe(12500);
    });

    it("20% tax for ₹5L-10L", () => {
      expect(applySlabs(1000000, OLD_SLABS)).toBe(112500);
    });

    it("30% tax above ₹10L", () => {
      expect(applySlabs(1500000, OLD_SLABS)).toBe(262500);
    });
  });

  describe("Slab computation (New Regime FY 2024-25)", () => {
    it("uses Budget 2024 slabs", () => {
      expect(getNewRegimeConfig("2024-25").slabs).toBe(NEW_SLABS_FY24_25);
    });

    it("zero tax below ₹3L", () => {
      expect(applySlabs(250000, NEW_SLABS_FY24_25)).toBe(0);
    });

    it("5% tax for ₹3L-7L", () => {
      expect(applySlabs(700000, NEW_SLABS_FY24_25)).toBe(20000);
    });

    it("10% tax for ₹7L-10L", () => {
      expect(applySlabs(1000000, NEW_SLABS_FY24_25)).toBe(50000);
    });

    it("15% tax for ₹10L-12L", () => {
      expect(applySlabs(1200000, NEW_SLABS_FY24_25)).toBe(80000);
    });

    it("20% tax for ₹12L-15L and 30% above ₹15L", () => {
      expect(applySlabs(1500000, NEW_SLABS_FY24_25)).toBe(140000);
      expect(applySlabs(2000000, NEW_SLABS_FY24_25)).toBe(290000);
    });
  });

  describe("Slab computation (New Regime FY 2025-26)", () => {
    it("uses Budget 2025 slabs", () => {
      const cfg = getNewRegimeConfig("2025-26");
      expect(cfg.slabs).toBe(NEW_SLABS_FY25_26);
      expect(cfg.rebateLimit).toBe(1200000);
      expect(cfg.maxRebate).toBe(60000);
      expect(cfg.standardDeduction).toBe(75000);
    });

    it("computes each FY 2025-26 bracket accurately", () => {
      expect(applySlabs(400000, NEW_SLABS_FY25_26)).toBe(0);
      expect(applySlabs(800000, NEW_SLABS_FY25_26)).toBe(20000);
      expect(applySlabs(1200000, NEW_SLABS_FY25_26)).toBe(60000);
      expect(applySlabs(1600000, NEW_SLABS_FY25_26)).toBe(120000);
      expect(applySlabs(2000000, NEW_SLABS_FY25_26)).toBe(200000);
      expect(applySlabs(2400000, NEW_SLABS_FY25_26)).toBe(300000);
      expect(applySlabs(3000000, NEW_SLABS_FY25_26)).toBe(480000);
    });
  });

  describe("Section 87A Rebate & Marginal Relief", () => {
    it("Old Regime: rebates full tax up to ₹5L taxable income", () => {
      expect(applyRebate87A(500000, applySlabs(500000, OLD_SLABS), "old", "2024-25")).toBe(0);
      expect(applyRebate87A(450000, applySlabs(450000, OLD_SLABS), "old", "2025-26")).toBe(0);
      expect(applyRebate87A(500001, applySlabs(500001, OLD_SLABS), "old", "2024-25")).toBe(12500);
    });

    it("New Regime FY 2024-25: full rebate up to ₹7L and marginal relief above ₹7L", () => {
      expect(applyRebate87A(700000, applySlabs(700000, NEW_SLABS_FY24_25), "new", "2024-25")).toBe(0);
      expect(applyRebate87A(699999, applySlabs(699999, NEW_SLABS_FY24_25), "new", "2024-25")).toBe(0);
      // Marginal relief: excess over ₹7L is ₹1,000 (slab tax ₹20,100 -> capped at ₹1,000)
      expect(applyRebate87A(701000, applySlabs(701000, NEW_SLABS_FY24_25), "new", "2024-25")).toBe(1000);
      expect(applyRebate87A(700001, applySlabs(700001, NEW_SLABS_FY24_25), "new", "2024-25")).toBe(1);
      // Above break-even point (₹7,27,778+), normal slab tax applies
      expect(applyRebate87A(800000, applySlabs(800000, NEW_SLABS_FY24_25), "new", "2024-25")).toBe(30000);
    });

    it("New Regime FY 2025-26: full rebate up to ₹12L (₹60k max) and marginal relief above ₹12L", () => {
      expect(applyRebate87A(1200000, applySlabs(1200000, NEW_SLABS_FY25_26), "new", "2025-26")).toBe(0);
      // Marginal relief: ₹12,10,000 -> slab tax ₹61,500, excess over ₹12L = ₹10,000
      expect(applyRebate87A(1210000, applySlabs(1210000, NEW_SLABS_FY25_26), "new", "2025-26")).toBe(10000);
      // ₹12,75,000 -> slab tax ₹71,250 < excess ₹75,000 -> slab tax applies
      expect(applyRebate87A(1275000, applySlabs(1275000, NEW_SLABS_FY25_26), "new", "2025-26")).toBe(71250);
    });
  });

  describe("Standard Deduction (capped at salary)", () => {
    it("caps old/new standard deduction at actual salary", () => {
      const lowSalary = computeRegimeTax({
        gross: 500000,
        salary: 30000,
        deductions: 0,
        hraExemption: 0,
        regime: "new",
        fy: "2025-26",
      });
      expect(lowSalary.standard_deduction).toBe(30000);
      expect(lowSalary.taxable_income).toBe(470000);

      const zeroSalary = computeRegimeTax({
        gross: 1000000,
        salary: 0,
        deductions: 0,
        hraExemption: 0,
        regime: "old",
        fy: "2024-25",
      });
      expect(zeroSalary.standard_deduction).toBe(0);
      expect(zeroSalary.taxable_income).toBe(1000000);
    });

    it("applies full ₹50k (old) and ₹75k (new) when salary exceeds cap", () => {
      const oldRes = computeRegimeTax({ gross: 1000000, salary: 1000000, deductions: 0, hraExemption: 0, regime: "old", fy: "2024-25" });
      const newRes = computeRegimeTax({ gross: 1000000, salary: 1000000, deductions: 0, hraExemption: 0, regime: "new", fy: "2024-25" });
      expect(oldRes.standard_deduction).toBe(STD_DED_OLD);
      expect(oldRes.taxable_income).toBe(950000);
      expect(newRes.standard_deduction).toBe(STD_DED_NEW);
      expect(newRes.taxable_income).toBe(925000);
    });
  });

  describe("Surcharge strict > thresholds", () => {
    it("charges 0 at and below ₹50L, 10% strictly above ₹50L up to ₹1Cr", () => {
      expect(computeSurcharge(5_000_000, 1_000_000, "new")).toBe(0);
      expect(computeSurcharge(5_000_000, 1_000_000, "old")).toBe(0);
      expect(computeSurcharge(5_000_001, 1_000_000, "new")).toBe(100_000);
      expect(computeSurcharge(10_000_000, 2_000_000, "new")).toBe(200_000);
    });

    it("charges 15% strictly above ₹1Cr up to ₹2Cr", () => {
      expect(computeSurcharge(10_000_001, 2_000_000, "new")).toBe(300_000);
      expect(computeSurcharge(20_000_000, 4_000_000, "old")).toBe(600_000);
    });

    it("charges 25% strictly above ₹2Cr up to ₹5Cr", () => {
      expect(computeSurcharge(20_000_001, 5_000_000, "new")).toBe(1_250_000);
      expect(computeSurcharge(50_000_000, 10_000_000, "old")).toBe(2_500_000);
    });

    it("charges 37% (old) / 25% cap (new) strictly above ₹5Cr", () => {
      expect(computeSurcharge(50_000_001, 10_000_000, "old")).toBe(3_700_000);
      expect(computeSurcharge(50_000_001, 10_000_000, "new")).toBe(2_500_000);
    });
  });

  describe("Separate surcharge and cess fields", () => {
    it("does NOT bundle surcharge into cess", () => {
      const res = computeRegimeTax({
        gross: 6_000_000,
        salary: 6_000_000,
        deductions: 0,
        hraExemption: 0,
        regime: "new",
        fy: "2024-25",
      });
      const expectedSurcharge = Math.round(res.tax_before_cess * 0.10);
      const expectedCess = Math.round((res.tax_before_cess + expectedSurcharge) * CESS_RATE);
      expect(res.surcharge).toBe(expectedSurcharge);
      expect(res.cess).toBe(expectedCess);
      expect(res.total_tax).toBe(res.tax_before_cess + res.surcharge + res.cess);
    });
  });

  describe("HRA exemption", () => {
    it("uses 50% of basic for metro and 40% for non-metro", () => {
      expect(computeHraExemption(300000, 600000, 360000, "Mumbai")).toBe(300000);
      expect(computeHraExemption(300000, 600000, 360000, "Jaipur")).toBe(240000);
    });
  });

  describe("computeTaxSummary (integration with mocked DB)", () => {
    it("includes capital gains in gross income and returns separate surcharge & cess", async () => {
      (db.income.findMany as any).mockResolvedValue([
        { incomeType: "salary", amount: 1_200_000 },
        { incomeType: "capital_gains", amount: 75_000 },
      ]);
      (db.deduction.findMany as any).mockResolvedValue([]);
      (db.document.findMany as any).mockResolvedValue([{ documentType: "form16", detectedDocType: "form16" }]);
      (db.extractedField.count as any).mockResolvedValue(0);
      (db.taxEstimation.upsert as any).mockResolvedValue({});

      const summary = await computeTaxSummary("user-1", "2025-26");
      expect(summary.income_summary.capital_gains).toBe(75_000);
      expect(summary.income_summary.gross).toBe(1_275_000);
      // New regime FY 2025-26: 12.75L - 75k std ded = 12L taxable -> 87A rebate -> ₹0 tax!
      expect(summary.regime_comparison.new_regime.taxable_income).toBe(1_200_000);
      expect(summary.regime_comparison.new_regime.total_tax).toBe(0);
      expect(summary.regime_comparison.new_regime.surcharge).toBe(0);
      expect(summary.regime_comparison.new_regime.cess).toBe(0);
      expect(summary.regime_comparison.recommended_regime).toBe("new");
      expect(summary.regime_comparison.old_regime.total_tax).toBeGreaterThan(0);
    });
  });
});
