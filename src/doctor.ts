// GP-24: Fail-Closed `blue doctor` report evaluator.
export interface DoctorCheck {
  name: string;
  ok: boolean;
  detail: string;
  fix?: string;
}

export interface DoctorReport {
  ok: boolean;
  passed: number;
  total: number;
  checks: DoctorCheck[];
  ts: string;
}

export function buildDoctorReport(checks: DoctorCheck[]): DoctorReport {
  const passed = checks.filter((c) => c.ok).length;
  return {
    ok: passed === checks.length,
    passed,
    total: checks.length,
    checks,
    ts: new Date().toISOString(),
  };
}
