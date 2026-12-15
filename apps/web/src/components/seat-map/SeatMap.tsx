import { SeatStatus } from "@dhoomdhaam/types";
import { formatPrice } from "@web/lib/format";
import { MAX_TICKETS_PER_EVENT, TierId, TIERS } from "@web/lib/tiers";
import { ticketCount, useEventSelection, useSelectionStore } from "@web/stores/selection-store";
import type { Seat, SeatPlan, SeatSection } from "@web/types/events";

type Props = {
  eventId: string;
  plan: SeatPlan;
  ownedTicketIds: string[];
  bookedTicketIds: string[];
};

/** Stage at the top, then VIP and Front Row seats, then the GA standing floor. */
export function SeatMap({ eventId, plan, ownedTicketIds, bookedTicketIds }: Props) {
  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-4 sm:p-6">
      <Legend prices={plan.prices} />

      <div className="mt-6 overflow-x-auto pb-2">
        <div className="mx-auto flex w-max min-w-full flex-col items-center gap-8">
          <div className="grid h-11 w-full max-w-md place-items-center rounded-b-[2.5rem] bg-stone-900 text-xs font-medium tracking-[0.35em] text-white">
            STAGE
          </div>

          {plan.sections.map((section) => (
            <SeatedSection
              key={section.tier}
              eventId={eventId}
              section={section}
              available={plan.available[section.tier]}
              price={plan.prices[section.tier]}
              ownedTicketIds={ownedTicketIds}
              bookedTicketIds={bookedTicketIds}
            />
          ))}

          <GaArea
            eventId={eventId}
            remaining={
              plan.ga.remaining +
              plan.ga.ticketIds.filter((ticketId) => ownedTicketIds.includes(ticketId)).length
            }
            capacity={plan.ga.capacity}
            price={plan.prices.ga}
          />
        </div>
      </div>
    </section>
  );
}

function Legend({ prices }: { prices: SeatPlan["prices"] }) {
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-stone-600">
      {Object.values(TierId).map((tier) => (
        <li key={tier} className="flex items-center gap-1.5">
          <span className={`h-3 w-3 rounded-sm ${TIERS[tier].swatch}`} />
          {TIERS[tier].label} · {formatPrice(prices[tier])}
        </li>
      ))}
      <li className="flex items-center gap-1.5">
        <span className="h-3 w-3 rounded-sm bg-orange-400" />
        Your ticket
      </li>
      <li className="flex items-center gap-1.5">
        <span className="h-3 w-3 rounded-sm border border-stone-300 bg-[repeating-linear-gradient(45deg,var(--color-stone-200)_0_2px,transparent_2px_4px)]" />
        Held by another fan
      </li>
      <li className="flex items-center gap-1.5">
        <span className="h-3 w-3 rounded-sm bg-stone-300" />
        Sold
      </li>
    </ul>
  );
}

function SeatedSection({
  eventId,
  section,
  available,
  price,
  ownedTicketIds,
  bookedTicketIds,
}: {
  eventId: string;
  section: SeatSection;
  available: number;
  price: number;
  ownedTicketIds: string[];
  bookedTicketIds: string[];
}) {
  const tier = TIERS[section.tier];
  return (
    <div className="flex flex-col items-center gap-2">
      <SectionHeading
        swatch={tier.swatch}
        label={tier.label}
        price={price}
        note={`${available} seats left`}
      />
      <div className="flex flex-col gap-1.5">
        {section.rows.map((row) => (
          <div key={row.label} className="flex items-center gap-2">
            <RowLabel label={row.label} />
            <div className="flex gap-5">
              {row.blocks.map((block, index) => (
                <div key={index} className="flex gap-1">
                  {block.map((seat) => (
                    <SeatButton
                      key={seat.id}
                      eventId={eventId}
                      seat={seat}
                      price={price}
                      ownedTicketIds={ownedTicketIds}
                      bookedTicketIds={bookedTicketIds}
                    />
                  ))}
                </div>
              ))}
            </div>
            <RowLabel label={row.label} />
          </div>
        ))}
      </div>
    </div>
  );
}

function SeatButton({
  eventId,
  seat,
  price,
  ownedTicketIds,
  bookedTicketIds,
}: {
  eventId: string;
  seat: Seat;
  price: number;
  ownedTicketIds: string[];
  bookedTicketIds: string[];
}) {
  const selection = useEventSelection(eventId);
  const toggleSeat = useSelectionStore((state) => state.toggleSeat);
  const tier = TIERS[seat.tier];
  const selected = selection.seatIds.includes(seat.id);
  const owned = seat.status === SeatStatus.Held && ownedTicketIds.includes(seat.id);
  const booked = seat.status === SeatStatus.Sold && bookedTicketIds.includes(seat.id);
  const name = `${tier.label}, row ${seat.row}, seat ${seat.number}`;
  const shape =
    "grid h-6 w-6 place-items-center rounded-t-md rounded-b-sm border text-[10px] leading-none font-medium";

  if (booked || (seat.status !== SeatStatus.Available && !selected)) {
    const held = seat.status === SeatStatus.Held;
    const unavailable = seat.status === SeatStatus.Blocked;
    return (
      <span
        role="img"
        aria-label={`${name}, ${booked ? "booked by you" : held ? "held by another fan" : unavailable ? "unavailable" : "sold"}`}
        title={
          booked
            ? "Booked by you"
            : held
              ? "Held by another fan"
              : unavailable
                ? "Unavailable"
                : "Sold"
        }
        className={`${shape} ${
          booked
            ? "border-orange-600 bg-orange-400 text-white"
            : held
              ? "border-stone-300 bg-[repeating-linear-gradient(45deg,var(--color-stone-200)_0_2px,transparent_2px_4px)] text-stone-400"
              : "border-stone-300 bg-stone-300 text-stone-400"
        }`}
      >
        {booked ? seat.number : ""}
      </span>
    );
  }

  const atLimit = !selected && ticketCount(selection) >= MAX_TICKETS_PER_EVENT;
  const isAvailable = seat.status === SeatStatus.Available;
  const selectable = isAvailable || owned;
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={`${name}, ${formatPrice(price)}`}
      title={
        !selectable
          ? `${seat.status === SeatStatus.Held ? "Held by another fan" : seat.status === SeatStatus.Blocked ? "Unavailable" : "Sold"}; remove it from your selection`
          : atLimit
            ? `Limit of ${MAX_TICKETS_PER_EVENT} tickets reached`
            : `Row ${seat.row}, seat ${seat.number}`
      }
      disabled={atLimit}
      onClick={() => toggleSeat(eventId, seat.id)}
      className={`${shape} cursor-pointer transition focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40 ${
        selected && selectable
          ? `${owned ? "border-orange-600 bg-orange-400 text-white shadow-sm" : tier.selected} ring-2 ring-orange-500 ring-offset-1`
          : isAvailable
            ? tier.available
            : seat.status === SeatStatus.Held
              ? "border-stone-300 bg-[repeating-linear-gradient(45deg,var(--color-stone-200)_0_2px,transparent_2px_4px)] text-stone-400"
              : "border-stone-400 bg-stone-300 text-stone-500"
      }`}
    >
      {isAvailable || owned ? seat.number : "×"}
    </button>
  );
}

function GaArea({
  eventId,
  remaining,
  capacity,
  price,
}: {
  eventId: string;
  remaining: number;
  capacity: number;
  price: number;
}) {
  const selection = useEventSelection(eventId);
  const setGaQuantity = useSelectionStore((state) => state.setGaQuantity);
  const tier = TIERS.ga;
  const quantity = selection.gaQuantity;
  const canAdd = quantity < remaining && ticketCount(selection) < MAX_TICKETS_PER_EVENT;

  return (
    <div className="flex w-full flex-col items-center gap-2">
      <SectionHeading
        swatch={tier.swatch}
        label={tier.label}
        price={price}
        note={`${remaining} of ${capacity} spots left`}
      />
      <div
        className={`flex w-full flex-col items-center gap-3 rounded-2xl border-2 border-dashed px-6 py-6 text-center sm:flex-row sm:justify-between sm:text-left ${
          quantity > 0 ? tier.selected : tier.available
        }`}
      >
        <div>
          <p className="font-medium">Standing floor</p>
          <p className="text-sm opacity-80">
            Spots aren't numbered: arrive early for the best view.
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
              disabled={quantity === 0}
              onClick={() => setGaQuantity(eventId, quantity - 1)}
            >
              −
            </StepperButton>
            <span className="w-8 text-center font-semibold tabular-nums" aria-live="polite">
              {quantity}
            </span>
            <StepperButton
              label="Add one"
              disabled={!canAdd}
              onClick={() => setGaQuantity(eventId, quantity + 1)}
            >
              +
            </StepperButton>
          </div>
        )}
      </div>
    </div>
  );
}

function StepperButton(props: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      aria-label={props.label}
      disabled={props.disabled}
      onClick={props.onClick}
      className="grid h-8 w-8 cursor-pointer place-items-center rounded-lg text-lg text-sky-900 hover:bg-sky-100 disabled:cursor-not-allowed disabled:text-stone-300 disabled:hover:bg-transparent"
    >
      {props.children}
    </button>
  );
}

function SectionHeading({
  swatch,
  label,
  price,
  note,
}: {
  swatch: string;
  label: string;
  price: number;
  note: string;
}) {
  return (
    <p className="flex items-center gap-2 text-sm">
      <span className={`h-2.5 w-2.5 rounded-full ${swatch}`} />
      <span className="font-medium">{label}</span>
      <span className="text-stone-500">
        {formatPrice(price)} · {note}
      </span>
    </p>
  );
}

function RowLabel({ label }: { label: string }) {
  return <span className="w-4 text-center text-xs font-medium text-stone-400">{label}</span>;
}
