import type { Metadata } from "next";

import { safeNext } from "@/lib/routing/next-path";
import { StaffSecondFactorForm } from "../../forms";
import { PageFrame } from "../../page-frame";

export const metadata: Metadata = { title: "Enter your code" };

type Props = { searchParams: Promise<{ next?: string }> };

export default async function SecondFactor({ searchParams }: Props) {
  const next = safeNext((await searchParams).next);
  return (
    <PageFrame title="Enter your code">
      <StaffSecondFactorForm next={next} />
    </PageFrame>
  );
}
