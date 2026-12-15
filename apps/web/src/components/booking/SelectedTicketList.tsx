import { formatPrice } from "@web/lib/format";

export type TicketSummaryLine = {
  key: string;
  label: string;
  detail?: string;
  quantity: number;
  amount: number;
  unavailable: boolean;
};

type SelectedTicketListProps = {
  lines: TicketSummaryLine[];
};

export function SelectedTicketList({ lines }: SelectedTicketListProps) {
  if (lines.length === 0) {
    return (
      <p className="mt-4 text-sm text-stone-500">
        Pick seats on the map, or add standing tickets on the General Admission floor.
      </p>
    );
  }

  return (
    <ul className="mt-4 divide-y divide-stone-100">
      {lines.map((line) => (
        <li key={line.key} className="flex justify-between gap-3 py-2.5 text-sm">
          <div>
            <p className="font-medium">
              {line.label} × {line.quantity}
            </p>
            {line.detail && <p className="text-stone-500">{line.detail}</p>}
            {line.unavailable && (
              <p className="text-xs text-rose-700">Some selected tickets are unavailable.</p>
            )}
          </div>
          <span className="font-medium tabular-nums">{formatPrice(line.amount)}</span>
        </li>
      ))}
    </ul>
  );
}
