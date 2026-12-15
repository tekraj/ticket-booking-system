import { useEffect, useState, type FormEvent } from "react";
import { HomeRegion } from "@dhoomdhaam/types";
import { trpcClient } from "@admini/trpc";
import type { AdminEventSummary } from "@admini/types/events";

type EventForm = {
  title: string;
  description: string;
  genre: string;
  performer: string;
  startsAt: string;
  endsAt: string;
  countryCode: string;
  countryName: string;
  homeRegion: HomeRegion;
  city: string;
  cityRegion: string;
  timeZone: string;
  venue: string;
  addressLine1: string;
  addressLine2: string;
  postalCode: string;
  latitude: string;
  longitude: string;
  vipPrice: string;
  vipCapacity: string;
  frontPrice: string;
  frontCapacity: string;
  gaPrice: string;
  gaCapacity: string;
};

function localDateTime(daysFromNow: number): string {
  const date = new Date(Date.now() + daysFromNow * 24 * 60 * 60 * 1000);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

const initialForm: EventForm = {
  title: "",
  description: "",
  genre: "Music",
  performer: "",
  startsAt: localDateTime(14),
  endsAt: "",
  countryCode: "NP",
  countryName: "Nepal",
  homeRegion: HomeRegion.Ap,
  city: "Kathmandu",
  cityRegion: "",
  timeZone: "Asia/Kathmandu",
  venue: "",
  addressLine1: "",
  addressLine2: "",
  postalCode: "",
  latitude: "27.7172",
  longitude: "85.3240",
  vipPrice: "100",
  vipCapacity: "40",
  frontPrice: "50",
  frontCapacity: "100",
  gaPrice: "10",
  gaCapacity: "300",
};

export function AdminEventsPage() {
  const [form, setForm] = useState(initialForm);
  const [events, setEvents] = useState<AdminEventSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [error, setError] = useState<string>();

  async function refreshEvents(): Promise<void> {
    setLoading(true);
    try {
      setEvents(await trpcClient.admin.listEvents.query());
      setError(undefined);
    } catch (cause) {
      setError(
        cause instanceof Error ? errorMessage(cause) : "The request failed. Please try again.",
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refreshEvents();
  }, []);

  function update<Field extends keyof EventForm>(field: Field, value: EventForm[Field]): void {
    setForm((current) => ({ ...current, [field]: value }));
  }

  async function createEvent(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const created = await trpcClient.admin.createEvent.mutate({
        title: form.title,
        description: form.description,
        genre: form.genre,
        performer: form.performer,
        startsAt: new Date(form.startsAt).toISOString(),
        ...(form.endsAt ? { endsAt: new Date(form.endsAt).toISOString() } : {}),
        country: {
          code: form.countryCode,
          name: form.countryName,
          homeRegion: form.homeRegion,
        },
        city: { name: form.city, region: form.cityRegion, timeZone: form.timeZone },
        venue: {
          name: form.venue,
          addressLine1: form.addressLine1,
          addressLine2: form.addressLine2,
          postalCode: form.postalCode,
          latitude: Number(form.latitude),
          longitude: Number(form.longitude),
        },
        tiers: {
          vip: { price: Number(form.vipPrice), capacity: Number(form.vipCapacity) },
          frontRow: { price: Number(form.frontPrice), capacity: Number(form.frontCapacity) },
          ga: { price: Number(form.gaPrice), capacity: Number(form.gaCapacity) },
        },
      });
      setNotice(`${created.title} is published with ${created.capacity} tickets.`);
      setForm((current) => ({ ...initialForm, startsAt: current.startsAt }));
      await refreshEvents();
    } catch (cause) {
      setError(
        cause instanceof Error ? errorMessage(cause) : "The request failed. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid items-start gap-8 xl:grid-cols-[minmax(0,1.3fr)_minmax(360px,0.7fr)]">
      <section className="rounded-2xl border border-stone-200 bg-white p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-rose-600">Event catalog</p>
            <h1 className="mt-1 text-2xl font-semibold">Create an event</h1>
            <p className="mt-2 text-sm text-stone-600">
              Set the venue, performance details, tier pricing, and initial inventory.
            </p>
          </div>
        </div>

        <form onSubmit={createEvent} className="mt-6 space-y-6">
          <fieldset className="grid gap-4 sm:grid-cols-2">
            <legend className="mb-3 font-semibold">Event details</legend>
            <TextField
              label="Event title"
              value={form.title}
              onChange={(v) => update("title", v)}
              required
            />
            <TextField
              label="Genre"
              value={form.genre}
              onChange={(v) => update("genre", v)}
              required
            />
            <TextField
              label="Performer"
              value={form.performer}
              onChange={(v) => update("performer", v)}
              required
            />
            <TextField
              label="Starts at (local time)"
              type="datetime-local"
              value={form.startsAt}
              onChange={(v) => update("startsAt", v)}
              required
            />
            <TextField
              label="Ends at (optional)"
              type="datetime-local"
              value={form.endsAt}
              onChange={(v) => update("endsAt", v)}
            />
            <label className="block text-sm font-medium sm:col-span-2">
              Description
              <textarea
                rows={3}
                maxLength={5000}
                value={form.description}
                onChange={(event) => update("description", event.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal"
              />
            </label>
          </fieldset>

          <fieldset className="grid gap-4 sm:grid-cols-2">
            <legend className="mb-3 font-semibold">Location and venue</legend>
            <TextField
              label="Venue name"
              value={form.venue}
              onChange={(v) => update("venue", v)}
              required
            />
            <TextField
              label="Address"
              value={form.addressLine1}
              onChange={(v) => update("addressLine1", v)}
              required
            />
            <TextField
              label="Address line 2"
              value={form.addressLine2}
              onChange={(v) => update("addressLine2", v)}
            />
            <TextField
              label="Postal code"
              value={form.postalCode}
              onChange={(v) => update("postalCode", v)}
            />
            <TextField
              label="City"
              value={form.city}
              onChange={(v) => update("city", v)}
              required
            />
            <TextField
              label="State / region"
              value={form.cityRegion}
              onChange={(v) => update("cityRegion", v)}
            />
            <TextField
              label="Time zone (IANA)"
              value={form.timeZone}
              onChange={(v) => update("timeZone", v)}
              required
            />
            <div className="grid grid-cols-2 gap-3">
              <TextField
                label="Country code"
                value={form.countryCode}
                onChange={(v) => update("countryCode", v)}
                required
                maxLength={2}
              />
              <TextField
                label="Country"
                value={form.countryName}
                onChange={(v) => update("countryName", v)}
                required
              />
            </div>
            <label className="block text-sm font-medium">
              Shard region
              <select
                value={form.homeRegion}
                onChange={(event) => {
                  const homeRegion = Object.values(HomeRegion).find(
                    (region) => region === event.target.value,
                  );
                  if (homeRegion) update("homeRegion", homeRegion);
                }}
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal"
              >
                <option value={HomeRegion.Us}>Americas (us)</option>
                <option value={HomeRegion.Eu}>Europe (eu)</option>
                <option value={HomeRegion.Ap}>Asia Pacific (ap)</option>
              </select>
            </label>
            <div className="grid grid-cols-2 gap-3">
              <TextField
                label="Latitude"
                type="number"
                step="any"
                value={form.latitude}
                onChange={(v) => update("latitude", v)}
                required
              />
              <TextField
                label="Longitude"
                type="number"
                step="any"
                value={form.longitude}
                onChange={(v) => update("longitude", v)}
                required
              />
            </div>
          </fieldset>

          <fieldset className="grid gap-4 sm:grid-cols-3">
            <legend className="mb-3 font-semibold">Ticket tiers (USD)</legend>
            <TierFields
              label="VIP"
              price={form.vipPrice}
              capacity={form.vipCapacity}
              onPrice={(v) => update("vipPrice", v)}
              onCapacity={(v) => update("vipCapacity", v)}
            />
            <TierFields
              label="Front Row"
              price={form.frontPrice}
              capacity={form.frontCapacity}
              onPrice={(v) => update("frontPrice", v)}
              onCapacity={(v) => update("frontCapacity", v)}
            />
            <TierFields
              label="General Admission"
              price={form.gaPrice}
              capacity={form.gaCapacity}
              onPrice={(v) => update("gaPrice", v)}
              onCapacity={(v) => update("gaCapacity", v)}
            />
          </fieldset>

          {error && (
            <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">
              {error}
            </p>
          )}
          {notice && (
            <p
              role="status"
              className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800"
            >
              {notice}
            </p>
          )}
          <button
            type="submit"
            disabled={busy}
            className="rounded-xl bg-rose-600 px-5 py-3 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
          >
            {busy ? "Creating event…" : "Publish event"}
          </button>
        </form>
      </section>

      <section className="rounded-2xl border border-stone-200 bg-white p-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium text-rose-600">Inventory</p>
            <h2 className="mt-1 text-xl font-semibold">Events</h2>
          </div>
          <button
            type="button"
            onClick={() => void refreshEvents()}
            className="rounded-lg border border-stone-300 px-3 py-2 text-sm hover:bg-stone-100"
          >
            Refresh
          </button>
        </div>
        {loading ? (
          <p className="mt-5 text-sm text-stone-500">Loading events…</p>
        ) : events.length === 0 ? (
          <p className="mt-5 text-sm text-stone-500">No events have been created yet.</p>
        ) : (
          <ul className="mt-5 divide-y divide-stone-100">
            {events.map((event) => (
              <li key={event.id} className="py-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="font-medium">{event.title}</h3>
                    <p className="mt-1 text-sm text-stone-500">
                      {event.venue}, {event.city}
                    </p>
                    <p className="mt-1 text-xs text-stone-500">
                      {new Date(event.startsAt).toLocaleString()}
                    </p>
                  </div>
                  <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800">
                    {event.status}
                  </span>
                </div>
                <p className="mt-3 text-sm text-stone-600">
                  {event.sold} / {event.capacity} tickets sold
                </p>
                <ul className="mt-2 flex flex-wrap gap-2">
                  {event.tiers.map((tier) => (
                    <li
                      key={tier.name}
                      className="rounded-full bg-stone-100 px-2.5 py-1 text-xs text-stone-700"
                    >
                      {tier.name} · ${(tier.priceCents / 100).toFixed(2)}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function TextField(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  step?: string;
  required?: boolean;
  maxLength?: number;
}) {
  return (
    <label className="block text-sm font-medium">
      {props.label}
      <input
        type={props.type ?? "text"}
        required={props.required}
        maxLength={props.maxLength}
        step={props.step}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
        className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-normal"
      />
    </label>
  );
}

function TierFields(props: {
  label: string;
  price: string;
  capacity: string;
  onPrice: (value: string) => void;
  onCapacity: (value: string) => void;
}) {
  return (
    <div className="rounded-xl border border-stone-200 p-4">
      <h3 className="font-medium">{props.label}</h3>
      <TextField
        label="Price (USD)"
        type="number"
        step="0.01"
        value={props.price}
        onChange={props.onPrice}
        required
      />
      <div className="mt-3">
        <TextField
          label="Capacity"
          type="number"
          step="1"
          value={props.capacity}
          onChange={props.onCapacity}
          required
        />
      </div>
    </div>
  );
}

function errorMessage(error: Error): string {
  return error.message || "The request failed. Please try again.";
}
