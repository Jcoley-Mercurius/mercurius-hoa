import { DemoOwnerOutcomeUnknown, failureReport } from "@/server/demo/owner-password";

const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/**
 * Runs the change. If the operator or the system stops the script meanwhile
 * (Ctrl-C, a closed terminal), it says the change may or may not have been saved
 * and exits 4, instead of ending without a word.
 */
export async function reportingInterruption<T>(change: () => Promise<T>, exit: (code: number) => void = process.exit): Promise<T> {
  const stop = () => {
    for (const line of failureReport(new DemoOwnerOutcomeUnknown(), true)) console.log(line);
    exit(4);
  };
  for (const signal of SIGNALS) process.once(signal, stop);
  try {
    return await change();
  } finally {
    for (const signal of SIGNALS) process.off(signal, stop);
  }
}
