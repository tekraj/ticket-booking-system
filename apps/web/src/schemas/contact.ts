import { z } from "zod";

export const CONTACT_TOPICS = {
  booking: "A booking or my tickets",
  payment: "A payment or a charge",
  event: "An event or a venue",
  other: "Something else",
} as const;

type Topic = keyof typeof CONTACT_TOPICS;

/**
 * One schema is the source of truth for the contact form: react-hook-form validates
 * against it through zodResolver, and the form's TypeScript type is inferred from it.
 * The api-gateway can reuse the same schema once the form is sent to it.
 */
export const contactSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Enter your name (at least 2 characters).")
    .max(80, "Keep your name under 80 characters."),
  email: z.string().trim().pipe(z.email("Enter a valid email address.")),
  topic: z.enum(Object.keys(CONTACT_TOPICS) as [Topic, ...Topic[]], {
    error: "Choose what your message is about.",
  }),
  bookingReference: z
    .string()
    .trim()
    .toUpperCase()
    .refine((value) => value === "" || /^DHM-[A-Z0-9]{6}$/.test(value), {
      message: "Booking references look like DHM-7K2Q9X.",
    }),
  message: z
    .string()
    .trim()
    .min(20, "Tell us a little more (at least 20 characters).")
    .max(1000, "Keep your message under 1,000 characters."),
});

export type ContactFormValues = z.infer<typeof contactSchema>;
