import type { PackageReport, RiskLevel } from "../types/reportSchema.ts";

export type HumanPolicy = "off" | "moderate" | "strict";
export type FailOn = "none" | "medium" | "high";

export interface HumanPolicyDecision {
  allowedToPrompt: boolean;
  autoApproved: boolean;
  blocked: boolean;
  reason: string | null;
}

const FAILING_LEVELS: Record<FailOn, RiskLevel[]> = {
  none: [],
  medium: ["medium", "high"],
  high: ["high"]
};

export function shouldFailInspection(report: PackageReport, failOn: FailOn): boolean {
  return FAILING_LEVELS[failOn].includes(report.risk.level);
}

export function evaluateHumanPolicy(options: {
  report: PackageReport;
  policy: HumanPolicy;
  allowRisk: RiskLevel | null;
  yes: boolean;
}): HumanPolicyDecision {
  const { report, policy, allowRisk, yes } = options;
  const { level } = report.risk;
  let reason: string | null = null;

  if (policy !== "off" && level === "high" && allowRisk !== "high") {
    reason = "High-risk package execution requires --allow-risk=high";
  } else if (policy === "strict" && level === "medium" && allowRisk !== "medium" && allowRisk !== "high") {
    reason = "Strict policy blocks medium-risk package execution unless --allow-risk=medium is passed";
  }

  const blocked = reason !== null;
  return { allowedToPrompt: !blocked, autoApproved: !blocked && yes && level === "low", blocked, reason };
}
