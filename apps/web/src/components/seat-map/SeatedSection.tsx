import { SeatStatus } from "@dhoomdhaam/types";
import { RowLabel } from "@web/components/seat-map/RowLabel";
import { SeatButton } from "@web/components/seat-map/SeatButton";
import { SectionHeading } from "@web/components/seat-map/SectionHeading";
import { TIERS } from "@web/lib/tiers";
import type { SeatSection } from "@web/types/events";

type SeatedSectionProps = {
  section: SeatSection;
  available: number;
  price: number;
  selectedSeatIds: string[];
  ownedTicketIds: string[];
  bookedTicketIds: string[];
  atTicketLimit: boolean;
  busy: boolean;
  onToggleSeat: (seatId: string) => void;
};

export function SeatedSection({
  section,
  available,
  price,
  selectedSeatIds,
  ownedTicketIds,
  bookedTicketIds,
  atTicketLimit,
  busy,
  onToggleSeat,
}: SeatedSectionProps) {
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
              {row.blocks.map((block) => (
                <div key={block[0]?.id ?? row.label} className="flex gap-1">
                  {block.map((seat) => {
                    const selected = selectedSeatIds.includes(seat.id);
                    const owned =
                      seat.status === SeatStatus.Held && ownedTicketIds.includes(seat.id);
                    const booked =
                      seat.status === SeatStatus.Sold && bookedTicketIds.includes(seat.id);
                    return (
                      <SeatButton
                        key={seat.id}
                        seat={seat}
                        price={price}
                        selected={selected}
                        owned={owned}
                        booked={booked}
                        atLimit={!selected && atTicketLimit}
                        busy={busy}
                        onToggleSeat={onToggleSeat}
                      />
                    );
                  })}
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
