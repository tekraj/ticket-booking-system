import { StepperButton } from "@web/components/seat-map/StepperButton";
import { formatPrice } from "@web/lib/format";
import { TIERS } from "@web/lib/tiers";

type GaFloorAreaProps = {
  remaining: number;
  capacity: number;
  price: number;
  quantity: number;
  atTicketLimit: boolean;
  busy: boolean;
  onChangeQuantity: (nextQuantity: number) => void;
};

export function GaFloorArea({
  remaining,
  capacity,
  price,
  quantity,
  atTicketLimit,
  busy,
  onChangeQuantity,
}: GaFloorAreaProps) {
  const tier = TIERS.ga;
  const canAdd = !busy && quantity < remaining && !atTicketLimit;
  const canRemove = !busy && quantity > 0;

  return (
    <div className="flex w-full flex-col items-center">
      <div
        className={`flex w-full flex-col items-center gap-3 rounded-2xl border-2 border-dashed px-6 py-6 text-center sm:flex-row sm:justify-between sm:text-left ${
          quantity > 0 ? tier.selected : tier.available
        }`}
      >
        <div className="min-w-0">
          <p className="text-sm font-semibold">{tier.label}</p>
          <p className="font-medium">Standing floor</p>
          <p className="text-sm opacity-80">
            Spots aren't numbered: arrive early for the best view.
          </p>
          <p className="mt-2 text-sm font-semibold">
            {formatPrice(price)} · {remaining} of {capacity} spots left
          </p>
        </div>

        {remaining === 0 ? (
          <span className="rounded-full bg-white/70 px-3 py-1 text-sm font-medium text-stone-500">
            Sold out
          </span>
        ) : (
          <div
            className="flex items-center gap-1 rounded-xl border border-sky-300 bg-white p-1"
            role="group"
            aria-label="General Admission tickets"
          >
            <StepperButton
              label="Remove one"
              disabled={!canRemove}
              onClick={() => onChangeQuantity(quantity - 1)}
            >
              −
            </StepperButton>
            <span className="w-8 text-center font-semibold tabular-nums" aria-live="polite">
              {quantity}
            </span>
            <StepperButton
              label="Add one"
              disabled={!canAdd}
              onClick={() => onChangeQuantity(quantity + 1)}
            >
              +
            </StepperButton>
          </div>
        )}
      </div>
    </div>
  );
}
