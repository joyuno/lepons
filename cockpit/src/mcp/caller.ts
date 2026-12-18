/** The header an AI CLI is registered to send, carrying the session it runs in. */
export const SESSION_HEADER = "x-lepons-session";
/** The header a SessionStart hook sends its own machine's clock in (epoch seconds): a remote PC's clock may differ from this one. */
export const CLOCK_HEADER = "x-lepons-at";
/** The variable the session's launch line sets and the header refers to. */
export const SESSION_VARIABLE = "LEPONS_SESSION";
/**
 * What a run that is no session (a delegated task, a scheduled run) sets the variable to. Not empty, so a CLI
 * that leaves out a header whose variable is empty still sends it, and never a key, so it names no session.
 */
export const NO_SESSION_KEY = "-";

/**
 * The session key as its variable carries it, for the header it goes into: a header takes printable ASCII only, and a
 * key holding a folder's name in Korean made Claude refuse the server ("Header 'x-lepons-session' has invalid value").
 * callerSession reads it back.
 */
export const sessionHeaderValue = (key: string): string => encodeURIComponent(key);

/** A header value read back as the key: encoded (sessionHeaderValue), or as sent before it was. */
function decoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** What a scheduled run made by a bot sets the variable to: no session, but the bot's key behind it (runOwner). */
export const ownedRunValue = (owner: string): string => NO_SESSION_KEY + sessionHeaderValue(owner);

/** The bot key a run carries (ownedRunValue), or undefined: a header that names no run's owner. Never an open session. */
export function runOwner(header: string | string[] | undefined): string | undefined {
  const value = Array.isArray(header) ? header[0] : header;
  return value !== undefined && value.length > NO_SESSION_KEY.length && value.startsWith(NO_SESSION_KEY) ? decoded(value.slice(NO_SESSION_KEY.length)) : undefined;
}

const UNKNOWN = "session_unknown: start this agent from a Lepons session";

/**
 * Which open AI session of this PC an MCP call comes from.
 *
 * Not every CLI expands variables in its MCP headers, so a header that still
 * holds the variable (`${LEPONS_SESSION}`, `{env:LEPONS_SESSION}`, ...) is no
 * header: it is never taken as a session name. Without a name, the PC's only
 * open session is the caller; with two or more there is no telling, so none.
 * Claude and Grok do expand `${LEPONS_SESSION}` (Claude's MCP docs: an unset
 * variable is sent as the text itself), and Lepons sets it for every run it
 * starts (a delegated one to NO_SESSION_KEY): that text is a CLI started
 * outside Lepons -- a Claude typed in a terminal -- never the PC's lone session.
 */
export function callerSession(
  header: string | string[] | undefined,
  endpointNodeId: string,
  aiSessions: readonly string[],
): { ok: true; key: string } | { ok: false; error: string } {
  const value = Array.isArray(header) ? header[0] : header;
  if (value === `\${${SESSION_VARIABLE}}`) return { ok: false, error: UNKNOWN };
  const named = value && !value.includes(SESSION_VARIABLE) ? value : undefined;
  const mine = aiSessions.filter((key) => key === endpointNodeId || key.startsWith(`${endpointNodeId}::`));
  const key = named === undefined ? (mine.length === 1 ? mine[0] : undefined) : (mine.find((k) => k === named) ?? mine.find((k) => k === decoded(named)));
  return key === undefined ? { ok: false, error: UNKNOWN } : { ok: true, key };
}
