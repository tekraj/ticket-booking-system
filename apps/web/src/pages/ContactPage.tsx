import { zodResolver } from "@hookform/resolvers/zod";
import { useState, type ReactNode } from "react";
import { useForm, type FieldError } from "react-hook-form";
import { CONTACT_TOPICS, contactSchema, type ContactFormValues } from "@web/schemas/contact";

const MESSAGE_MAX = 1000;

export function ContactPage() {
  const [sentTo, setSentTo] = useState<string>();
  const {
    register,
    handleSubmit,
    reset,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<ContactFormValues>({
    resolver: zodResolver(contactSchema),
    // Validate a field when it loses focus, then on every change once it has an error.
    mode: "onTouched",
    defaultValues: { name: "", email: "", bookingReference: "", message: "" },
  });

  // Static for now: no API call. handleSubmit only calls this with values that passed the schema.
  const onSubmit = async (values: ContactFormValues) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    setSentTo(values.email);
    reset();
  };

  const messageLength = watch("message")?.length ?? 0;

  return (
    <div className="mx-auto max-w-2xl px-4 py-12">
      <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Contact us</h1>
      <p className="mt-2 text-stone-600">
        Questions about a booking, a payment or an event? Send us a message and we'll reply by
        email.
      </p>

      {sentTo && (
        <div
          role="status"
          className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
        >
          Thanks! Your message is on its way. We'll reply to <strong>{sentTo}</strong>.
          <span className="block text-emerald-700/80">(Preview only: nothing was sent.)</span>
        </div>
      )}

      <form
        noValidate
        onSubmit={handleSubmit(onSubmit)}
        className="mt-8 space-y-5 rounded-2xl border border-stone-200 bg-white p-5 sm:p-6"
      >
        <div className="grid gap-5 sm:grid-cols-2">
          <Field id="name" label="Name" error={errors.name?.message}>
            <input
              id="name"
              autoComplete="name"
              {...register("name")}
              {...fieldProps("name", errors.name)}
            />
          </Field>
          <Field id="email" label="Email" error={errors.email?.message}>
            <input
              id="email"
              type="email"
              autoComplete="email"
              {...register("email")}
              {...fieldProps("email", errors.email)}
            />
          </Field>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <Field id="topic" label="Topic" error={errors.topic?.message}>
            <select
              id="topic"
              defaultValue=""
              {...register("topic")}
              {...fieldProps("topic", errors.topic)}
            >
              <option value="" disabled>
                Choose a topic
              </option>
              {Object.entries(CONTACT_TOPICS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Field
            id="bookingReference"
            label="Booking reference"
            hint="Optional"
            error={errors.bookingReference?.message}
          >
            <input
              id="bookingReference"
              placeholder="DHM-7K2Q9X"
              {...register("bookingReference")}
              {...fieldProps("bookingReference", errors.bookingReference)}
            />
          </Field>
        </div>

        <Field
          id="message"
          label="Message"
          hint={`${messageLength} / ${MESSAGE_MAX}`}
          error={errors.message?.message}
        >
          <textarea
            id="message"
            rows={6}
            {...register("message")}
            {...fieldProps("message", errors.message)}
          />
        </Field>

        <div className="flex items-center justify-end gap-3 pt-1">
          <button
            type="button"
            onClick={() => reset()}
            className="cursor-pointer rounded-xl px-4 py-2.5 text-sm text-stone-600 hover:bg-stone-100"
          >
            Reset
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="cursor-pointer rounded-xl bg-rose-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-rose-700 disabled:cursor-wait disabled:opacity-70"
          >
            {isSubmitting ? "Sending…" : "Send message"}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Shared input styling plus the accessibility wiring between a control and its error. */
function fieldProps(id: string, error: FieldError | undefined) {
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

function Field(props: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between">
        <label htmlFor={props.id} className="text-sm font-medium">
          {props.label}
        </label>
        {props.hint && <span className="text-xs text-stone-400">{props.hint}</span>}
      </div>
      {props.children}
      {props.error && (
        <p id={`${props.id}-error`} className="mt-1.5 text-sm text-red-600">
          {props.error}
        </p>
      )}
    </div>
  );
}
