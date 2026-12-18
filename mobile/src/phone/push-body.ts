/**
 * The body of POST /api/push-token, by what asking for a token gave: the token, null when none can be had (notifications
 * refused or unavailable), undefined when getting one failed. holds: this app answers the questions the PC holds for
 * Claude (a form `hook-…`), so it goes with a token or null -- a phone that said no still answers them. null makes the
 * PC forget any token it had (none would show). A failure sends nothing: the PC keeps the token and holds it has.
 */
export const pushBody = (token: string | null | undefined, done?: boolean) =>
  token === undefined ? undefined : { token, prefs: { done, holds: true as const } };
