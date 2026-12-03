import type { Metadata } from "next";

import { SecondFactorForm } from "../../forms";
import { PageFrame } from "../../page-frame";
import { safeNext } from "@/lib/routing/next-path";

export const metadata: Metadata = { title: "Enter your code" };

type Props = { searchParams: Promise<{ next?: string }> };

export default async function SecondFactor({ searchParams }: Props) {
  const next = safeNext((await searchParams).next);
  return (
    <PageFrame title="Enter your code">
      <SecondFactorForm next={next} />
    </PageFrame>
  );
}
