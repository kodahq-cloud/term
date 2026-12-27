import { Call, Events } from "@wailsio/runtime";

export const FORCE_LOGOUT_EVENT = "koda-term:force-logout";

/** Invokes a bound Go service method by its fully-qualified Wails3 name. */
export async function callService<T>(method: string, ...args: unknown[]): Promise<T> {
  try {
    return (await Call.ByName(method, ...args)) as T;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err ?? "");
    if (msg.includes("SESSION_EXPIRED")) {
      window.dispatchEvent(new Event(FORCE_LOGOUT_EVENT));
    }
    throw err;
  }
}

/** Subscribes to a backend event and receives its payload directly. */
export function eventsOn<T>(eventName: string, callback: (data: T) => void): () => void {
  return Events.On(eventName, (event: { data: T }) => callback(event?.data));
}
