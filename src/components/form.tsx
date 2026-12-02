"use client";

import { useEffect, useId, useRef } from "react";
import { useFormStatus } from "react-dom";

import { cn } from "@/lib/utils";

/**
 * Plain, accessible form parts for the Workspace (D-039: no design system yet).
 * Every field has a visible label, hints and errors are tied to it with
 * aria-describedby, and a form's problem is announced and focused.
 */

export function FormProblem({ message }: { message: string | null | undefined }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (message) ref.current?.focus();
  }, [message]);
  if (!message) return null;
  return (
    <div
      ref={ref}
      role="alert"
      tabIndex={-1}
      className="mb-6 rounded-md border-2 border-problem bg-problem-background p-4 font-semibold text-problem"
    >
      {message}
    </div>
  );
}

export function Field({
  label,
  hint,
  className,
  ...input
}: React.InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: React.ReactNode }) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div className={cn("mb-5", className)}>
      <label htmlFor={id} className="block font-semibold">
        {label}
      </label>
      {hint && (
        <p id={hintId} className="mt-1 text-muted-foreground">
          {hint}
        </p>
      )}
      <input
        id={id}
        aria-describedby={hint ? hintId : undefined}
        className="mt-2 block w-full max-w-md rounded-md border-2 border-foreground/60 bg-white px-3 py-2 text-lg"
        {...input}
      />
    </div>
  );
}

/** The single two-factor code box (D-164): one field, paste and autofill welcome. */
export function CodeField({ label = "Authentication code", hint }: { label?: string; hint: React.ReactNode }) {
  return (
    <Field
      label={label}
      hint={hint}
      name="code"
      type="text"
      autoComplete="one-time-code"
      autoCapitalize="off"
      autoCorrect="off"
      spellCheck={false}
      required
    />
  );
}

export function SubmitButton({ children, className }: { children: React.ReactNode; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      aria-disabled={pending}
      onClick={(event) => {
        if (pending) event.preventDefault();
      }}
      className={cn(
        "rounded-md bg-primary px-5 py-3 text-lg font-semibold text-primary-foreground",
        pending && "opacity-70",
        className,
      )}
    >
      {children}
    </button>
  );
}
