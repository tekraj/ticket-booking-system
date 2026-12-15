import { GaFloorArea } from "@web/components/seat-map/GaFloorArea";
import { SeatedSection } from "@web/components/seat-map/SeatedSection";
import { SeatMapLegend } from "@web/components/seat-map/SeatMapLegend";
import type { SeatPlan } from "@web/types/events";

type SeatMapProps = {
  plan: SeatPlan;
  selectedSeatIds: string[];
  gaQuantity: number;
  ownedTicketIds: string[];
  bookedTicketIds: string[];
  remainingQuota: number;
  busy: boolean;
  onToggleSeat: (seatId: string) => void;
  onChangeGaQuantity: (nextQuantity: number) => void;
};

/** Stage at the top, then VIP and Front Row seats, then the GA standing floor. */
export function SeatMap({
  plan,
  selectedSeatIds,
  gaQuantity,
  ownedTicketIds,
  bookedTicketIds,
  remainingQuota,
  busy,
  onToggleSeat,
  onChangeGaQuantity,
}: SeatMapProps) {
  const selectedTotal = selectedSeatIds.length + gaQuantity;
  const atTicketLimit = selectedTotal >= remainingQuota;
  const gaRemaining =
    plan.ga.remaining +
    plan.ga.ticketIds.filter((ticketId) => ownedTicketIds.includes(ticketId)).length;

  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-4 sm:p-6">
      <SeatMapLegend prices={plan.prices} />

      <div className="mt-6 overflow-x-auto pb-2">
        <div className="mx-auto flex w-max min-w-full flex-col items-center gap-8">
          <div className="grid h-11 w-full max-w-md place-items-center rounded-b-[2.5rem] bg-stone-900 text-xs font-medium tracking-[0.35em] text-white">
            STAGE
          </div>

          {plan.sections.map((section) => (
            <SeatedSection
              key={section.tier}
              section={section}
              available={plan.available[section.tier]}
              price={plan.prices[section.tier]}
              selectedSeatIds={selectedSeatIds}
              ownedTicketIds={ownedTicketIds}
              bookedTicketIds={bookedTicketIds}
              atTicketLimit={atTicketLimit}
              busy={busy}
              onToggleSeat={onToggleSeat}
            />
          ))}

          <GaFloorArea
            remaining={gaRemaining}
            capacity={plan.ga.capacity}
            price={plan.prices.ga}
            quantity={gaQuantity}
            atTicketLimit={atTicketLimit}
            busy={busy}
            onChangeQuantity={onChangeGaQuantity}
          />
        </div>
      </div>
    </section>
  );
}
