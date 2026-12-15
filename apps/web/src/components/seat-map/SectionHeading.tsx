import { formatPrice } from "@web/lib/format";

type SectionHeadingProps = {
  swatch: string;
  label: string;
  price: number;
  note: string;
};

export function SectionHeading({ swatch, label, price, note }: SectionHeadingProps) {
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
