import { Link } from "@tanstack/react-router";

type NotFoundPageProps = {
  message?: string;
};

export function NotFoundPage({ message = "We couldn't find that page." }: NotFoundPageProps) {
  return (
    <div className="mx-auto max-w-md px-4 py-24 text-center">
      <p className="text-sm font-medium text-rose-600">404</p>
      <h1 className="mt-2 text-2xl font-semibold">Nothing here</h1>
      <p className="mt-2 text-stone-600">{message}</p>
      <Link
        to="/"
        className="mt-6 inline-block rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700"
      >
        Browse events
      </Link>
    </div>
  );
}
