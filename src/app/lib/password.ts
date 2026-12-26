// The app's one password rule, as registration and "change password" have always asked: at
// least 6 characters. The reset link uses it through this file, page and server alike, so the
// form can never promise what the server then refuses. Pure: shared by client and server.

export const PASSWORD_MIN = 6;
const PASSWORD_MAX = 128;
export const PASSWORD_HINT = `At least ${PASSWORD_MIN} characters`;

/** Why this password cannot be used, or null when it can. */
export function passwordError(password: unknown): string | null {
  if (typeof password !== "string" || password.length < PASSWORD_MIN) return `Password must be at least ${PASSWORD_MIN} characters long`;
  if (password.length > PASSWORD_MAX) return `Password must be at most ${PASSWORD_MAX} characters long`;
  return null;
}
