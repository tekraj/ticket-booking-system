import { Link } from "@tanstack/react-router";

const CURRENT_YEAR = new Date().getFullYear();

export function Footer() {
  return (
    <footer className="border-t border-stone-200 bg-white">
      <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-6 text-sm text-stone-500 sm:flex-row sm:items-center sm:justify-between">
        <p>
          <span className="font-medium text-stone-700">Dhoomdhaam</span> · Concert tickets for fans
          everywhere. Every seat is sold exactly once.
        </p>
        <p className="flex items-center gap-3">
          <Link to="/contact" className="hover:text-stone-800">
            Contact us
          </Link>
          <span>All prices in USD · © {CURRENT_YEAR} Dhoomdhaam</span>
        </p>
      </div>
    </footer>
  );
}
