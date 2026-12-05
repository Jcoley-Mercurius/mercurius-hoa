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

const CONTROL = "mt-2 block w-full max-w-md rounded-md border-2 border-foreground/60 bg-white px-3 py-2 text-lg";

function Labelled({
  label,
  hint,
  className,
  children,
}: {
  label: string;
  hint?: React.ReactNode;
  className?: string;
  children: (ids: { id: string; describedBy: string | undefined }) => React.ReactNode;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div className={cn("mb-5", className)}>
      <label htmlFor={id} className="block font-semibold">
        {label}
      </label>
      {hint && (
        <p id={hintId} className="mt-1 max-w-prose text-muted-foreground">
          {hint}
        </p>
      )}
      {children({ id, describedBy: hint ? hintId : undefined })}
    </div>
  );
}

export function TextAreaField({
  label,
  hint,
  className,
  ...textarea
}: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; hint?: React.ReactNode }) {
  return (
    <Labelled label={label} hint={hint} className={className}>
      {({ id, describedBy }) => (
        <textarea id={id} aria-describedby={describedBy} rows={4} className={cn(CONTROL, "max-w-xl")} {...textarea} />
      )}
    </Labelled>
  );
}

export function SelectField({
  label,
  hint,
  className,
  options,
  ...select
}: React.ComponentProps<"select"> & {
  label: string;
  hint?: React.ReactNode;
  options: readonly { value: string; label: string }[];
}) {
  return (
    <Labelled label={label} hint={hint} className={className}>
      {({ id, describedBy }) => (
        <select id={id} aria-describedby={describedBy} className={CONTROL} {...select}>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )}
    </Labelled>
  );
}

export function CheckboxField({
  label,
  hint,
  className,
  ...input
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> & { label: string; hint?: React.ReactNode }) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div className={cn("mb-5 flex items-start gap-3", className)}>
      <input
        id={id}
        type="checkbox"
        aria-describedby={hint ? hintId : undefined}
        className="mt-1 size-6 shrink-0 accent-primary"
        {...input}
      />
      <div>
        <label htmlFor={id} className="font-semibold">
          {label}
        </label>
        {hint && (
          <p id={hintId} className="mt-1 max-w-prose text-muted-foreground">
            {hint}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * One choice from a few, as radio buttons in a fieldset whose legend asks the
 * question. The hint is tied to every option.
 */
export function RadioGroupField({
  legend,
  hint,
  name,
  options,
  defaultValue,
  required,
  className,
  onChange,
}: {
  legend: string;
  hint?: React.ReactNode;
  name: string;
  options: readonly { value: string; label: string }[];
  defaultValue?: string;
  required?: boolean;
  className?: string;
  /** Called with the option chosen, for a choice that shows or hides other fields. */
  onChange?: (value: string) => void;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <fieldset className={cn("mb-5", className)} aria-describedby={hint ? hintId : undefined}>
      <legend className="font-semibold">{legend}</legend>
      {hint && (
        <div id={hintId} className="mt-1 max-w-prose text-muted-foreground">
          {hint}
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-x-6 gap-y-2">
        {options.map((option) => (
          <label key={option.value} className="flex items-center gap-2">
            <input
              type="radio"
              name={name}
              value={option.value}
              defaultChecked={defaultValue === option.value}
              required={required}
              onChange={onChange && (() => onChange(option.value))}
              className="size-6 accent-primary"
            />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** A quiet confirmation after a save, announced to screen readers. */
export function SavedStatus({ message }: { message: string | null | undefined }) {
  return (
    <p role="status" className="mt-3 min-h-6 font-semibold text-success">
      {message}
    </p>
  );
}
