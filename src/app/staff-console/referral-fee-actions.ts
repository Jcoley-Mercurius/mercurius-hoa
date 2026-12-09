"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { CommandRefused } from "@/server/commands/command";
import type { FeeMove } from "@/server/referrals/fee";
import { moveReferralFee } from "@/server/staff-console/referral-fees";
import { staffServices } from "@/server/staff-console/runtime";
import type { FormState } from "./actions";
import { requireStaff } from "./session";

/** Moving a Referral Fee entry (D-113): invoiced, paid or Written off, each logged. */

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

async function move(feeId: string, feeMove: FeeMove, values: Record<string, string>): Promise<FormState> {
  const staff = await requireStaff();
  try {
    await moveReferralFee(staffServices(), staff, feeId, feeMove);
  } catch (error) {
    if (error instanceof CommandRefused) return { problem: error.message, values };
    throw error;
  }
  revalidatePath("/referral-fees");
  redirect(`/referral-fees/${feeId}?done=${feeMove.to}`);
}

export async function invoiceFeeAction(feeId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const values = { invoicedOn: text(form, "invoicedOn"), reference: text(form, "reference") };
  return move(feeId, { to: "invoiced", ...values }, values);
}

export async function markFeePaidAction(feeId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const values = { paidOn: text(form, "paidOn") };
  return move(feeId, { to: "paid", ...values }, values);
}

export async function writeOffFeeAction(feeId: string, _previous: FormState, form: FormData): Promise<FormState> {
  const values = { reason: text(form, "reason") };
  return move(feeId, { to: "written_off", ...values }, values);
}
