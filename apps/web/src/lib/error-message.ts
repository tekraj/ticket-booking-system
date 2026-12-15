const INTERNAL_SERVER_ERROR_MESSAGE =
  "Something went wrong on our end. Please try again in a moment.";

function isInternalServerError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("data" in error)) return false;
  const data = error.data;
  if (typeof data !== "object" || data === null) return false;

  return (
    ("code" in data && data.code === "INTERNAL_SERVER_ERROR") ||
    ("httpStatus" in data && typeof data.httpStatus === "number" && data.httpStatus >= 500)
  );
}

export function getUserFacingErrorMessage(error: unknown): string {
  if (isInternalServerError(error)) return INTERNAL_SERVER_ERROR_MESSAGE;
  if (error instanceof Error && error.message) return error.message;
  return "The request failed. Please try again.";
}
