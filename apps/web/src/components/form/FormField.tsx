import type { ReactNode } from "react";
import type { FieldError } from "react-hook-form";

/** Shared input styling plus accessibility attributes between a control and its error. */
export function fieldProps(id: string, error: FieldError | undefined) {
  return {
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? `${id}-error` : undefined,
    className: `w-full rounded-xl border bg-white px-3 py-2.5 text-sm outline-none placeholder:text-stone-400 focus:ring-2 ${
      error
        ? "border-red-400 focus:border-red-500 focus:ring-red-100"
        : "border-stone-300 focus:border-rose-400 focus:ring-rose-100"
    }`,
  };
}

type FormFieldProps = {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
};

export function FormField({ id, label, hint, error, children }: FormFieldProps) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        {hint && <span className="text-xs text-stone-400">{hint}</span>}
      </div>
      {children}
      {error && (
        <p id={`${id}-error`} className="mt-1.5 text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
