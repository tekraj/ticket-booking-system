import { useState, type FormEvent } from "react";
import { CheckoutOutcome } from "@dhoomdhaam/types";
import { formatPrice } from "@web/lib/format";

type CheckoutFormProps = {
  amountCents: number;
  payerName: string;
  canCheckout: boolean;
  busy: boolean;
  onSubmitCheckout: (outcome: CheckoutOutcome) => Promise<void>;
};

export function CheckoutForm({
  amountCents,
  payerName,
  canCheckout,
  busy,
  onSubmitCheckout,
}: CheckoutFormProps) {
  const [outcome, setOutcome] = useState<CheckoutOutcome>(CheckoutOutcome.Approve);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    await onSubmitCheckout(outcome);
  }

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="mt-4 space-y-3">
      <p className="text-sm text-stone-600">{formatPrice(amountCents / 100)}</p>
      <p className="text-sm text-stone-600">Paying as {payerName}</p>
      <label className="block text-sm font-medium">
        Test payment result
        <select
          value={outcome}
          disabled={busy}
          onChange={(event) =>
            setOutcome(
              event.target.value === CheckoutOutcome.Decline
                ? CheckoutOutcome.Decline
                : CheckoutOutcome.Approve,
            )
          }
          className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal disabled:opacity-60"
        >
          <option value={CheckoutOutcome.Approve}>Approve payment</option>
          <option value={CheckoutOutcome.Decline}>Decline payment</option>
        </select>
      </label>
      <button
        type="submit"
        disabled={!canCheckout}
        className="w-full cursor-pointer rounded-xl bg-rose-600 px-4 py-3 text-sm font-semibold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:bg-stone-200 disabled:text-stone-400"
      >
        {busy ? "Processing…" : "Complete checkout"}
      </button>
    </form>
  );
}
