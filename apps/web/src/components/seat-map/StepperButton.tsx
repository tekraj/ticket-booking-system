type StepperButtonProps = {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: string;
};

export function StepperButton({ label, disabled, onClick, children }: StepperButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="grid h-8 w-8 cursor-pointer place-items-center rounded-lg text-lg text-sky-900 hover:bg-sky-100 disabled:cursor-not-allowed disabled:text-stone-300 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  );
}
