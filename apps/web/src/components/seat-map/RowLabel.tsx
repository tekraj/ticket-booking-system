type RowLabelProps = {
  label: string;
};

export function RowLabel({ label }: RowLabelProps) {
  return <span className="w-4 text-center text-xs font-medium text-stone-400">{label}</span>;
}
