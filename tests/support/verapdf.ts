import { execFile } from "node:child_process";
import { basename, dirname, resolve } from "node:path";
import { promisify } from "node:util";

/**
 * veraPDF's PDF/UA-1 check (D-160, D-166), run from its Docker image: Docker is
 * already needed for the local Supabase stack, here and in CI. CI pulls the
 * image before the tests run.
 */

export const VERAPDF_IMAGE = "verapdf/cli:v1.30.4";

export interface VeraPdfResult {
  compliant: boolean;
  /** Each failed rule: its clause, test number and description. */
  failures: string[];
}

export async function checkPdfUa1(file: string): Promise<VeraPdfResult> {
  const path = resolve(file);
  const { stdout } = await promisify(execFile)(
    "docker",
    ["run", "--rm", "-v", `${dirname(path)}:/data:ro`, VERAPDF_IMAGE, "--flavour", "ua1", "--format", "json", `/data/${basename(path)}`],
    { maxBuffer: 64 * 1024 * 1024 },
  ).catch((error: { stdout?: string; stderr?: string; message: string }) => {
    // veraPDF exits non-zero for a file that fails; its report is still on stdout.
    if (error.stdout) return { stdout: error.stdout };
    throw new Error(`veraPDF didn't run: ${error.stderr || error.message}`);
  });
  const report = JSON.parse(stdout) as {
    report: {
      jobs: {
        validationResult?: {
          compliant: boolean;
          details: { ruleSummaries: { clause: string; testNumber: number; description: string }[] };
        }[];
        taskException?: { exceptionMessage?: string };
      }[];
    };
  };
  const job = report.report.jobs[0];
  const result = job?.validationResult?.[0];
  if (!result) throw new Error(`veraPDF couldn't check ${file}: ${job?.taskException?.exceptionMessage ?? "no result"}`);
  return {
    compliant: result.compliant,
    failures: result.details.ruleSummaries.map((rule) => `${rule.clause}-${rule.testNumber}: ${rule.description}`),
  };
}
