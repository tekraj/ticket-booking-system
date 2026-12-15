import { PaymentStatus } from "@dhoomdhaam/types";
import type { CheckoutResult } from "@web/types/booking";

type BookingNoticeProps = {
  checkoutResult?: CheckoutResult;
  notice?: string;
};

export function BookingNotice({ checkoutResult, notice }: BookingNoticeProps) {
  return (
    <>
      {checkoutResult && (
        <p
          role="status"
          className={`mt-3 rounded-lg px-3 py-2 text-sm ${
            checkoutResult.status === PaymentStatus.Succeeded
              ? "bg-emerald-50 text-emerald-800"
              : "bg-rose-50 text-rose-800"
          }`}
        >
          {checkoutResult.status === PaymentStatus.Succeeded
            ? "Payment approved"
            : checkoutResult.seatsReleased
              ? "Payment declined (maximum attempts reached · hold released)"
              : `Payment declined · ${checkoutResult.attemptsRemaining} attempt${checkoutResult.attemptsRemaining === 1 ? "" : "s"} remaining`}{" "}
          · Reference {checkoutResult.reference}
        </p>
      )}
      {notice && (
        <p role="alert" className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          {notice}
        </p>
      )}
    </>
  );
}
