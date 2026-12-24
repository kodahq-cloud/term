import { Call, Events } from "@wailsio/runtime";

/** Invokes a bound Go service method by its fully-qualified Wails3 name. */
export function callService<T>(method: string, ...args: unknown[]): Promise<T> {
  return Call.ByName(method, ...args) as Promise<T>;
}

/** Subscribes to a backend event and receives its payload directly. */
export function eventsOn<T>(eventName: string, callback: (data: T) => void): () => void {
  return Events.On(eventName, (event: { data: T }) => callback(event?.data));
}
