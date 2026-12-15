import { TierId, TIERS } from "@web/lib/tiers";

export function HeroBanner() {
  return (
    <section className="border-b border-stone-200 bg-gradient-to-b from-rose-50 to-stone-50">
      <div className="mx-auto max-w-6xl px-4 py-12 sm:py-16">
        <p className="text-sm font-medium tracking-wide text-rose-600 uppercase">
          Concerts worldwide
        </p>
        <h1 className="mt-2 max-w-2xl text-3xl font-semibold tracking-tight sm:text-4xl">
          Find a show, pick your seats, and they're yours. No one else's.
        </h1>
        <p className="mt-4 max-w-2xl text-stone-600">
          Book concerts in any city from anywhere in the world. Choose exact seats in VIP or Front
          Row, or grab standing General Admission tickets. Seats you pick are held for you for 10
          minutes while you pay, and every ticket is sold exactly once.
        </p>
        <ul className="mt-6 flex flex-wrap gap-2 text-sm">
          {Object.values(TierId).map((tier) => (
            <li
              key={tier}
              className="flex items-center gap-2 rounded-full border border-stone-200 bg-white px-3 py-1.5"
            >
              <span className={`h-2.5 w-2.5 rounded-full ${TIERS[tier].swatch}`} />
              {TIERS[tier].label} pricing is set per event
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
