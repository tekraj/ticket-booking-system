const WEB_USER_TOKEN_KEY = "dhoomdhaam.web-user-token";

export function getWebUserToken(): string | null {
  return typeof window === "undefined" ? null : window.localStorage.getItem(WEB_USER_TOKEN_KEY);
}

export function setWebUserToken(token: string): void {
  window.localStorage.setItem(WEB_USER_TOKEN_KEY, token);
}

export function clearWebUserToken(): void {
  window.localStorage.removeItem(WEB_USER_TOKEN_KEY);
}
