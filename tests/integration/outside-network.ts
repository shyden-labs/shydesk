// The integration suite reaches nothing outside the runner (shyden-labs/shydesk#394): its database
// is workerd's D1 on this machine, so a connection to any other host is refused, naming the host
// and the test that tried it. Loopback stays open, because the tests talk to the local workerd
// through it. Installed in every test file (vitest.integration.config.ts setupFiles) and in the
// global setup, which builds the database.
import net from 'node:net';
import tls from 'node:tls';

/** Marks the globals once the refusal is installed, so a second install changes nothing. */
const INSTALLED = Symbol.for('shydesk.integration.outside-network');

/** True for the addresses that never leave this machine. */
export function isLoopback(host: string): boolean {
  const bare = host.replace(/^\[|\]$/g, '').toLowerCase();
  return bare === 'localhost' || bare === '::1' || bare.startsWith('127.') || bare === '::ffff:127.0.0.1';
}

/** The host a fetch reaches, from any of the inputs fetch takes. */
export function fetchHost(input: unknown): string {
  if (typeof input === 'string') return new URL(input).hostname;
  if (input instanceof URL) return input.hostname;
  if (input instanceof Request) return new URL(input.url).hostname;
  throw new TypeError('fetch was given an input the outside-network refusal cannot read');
}

/** The host a socket connect reaches: an options object, or (port, host), or a path for a local socket. */
export function connectHost(args: unknown[]): string {
  const [first, second] = args;
  if (typeof first === 'object' && first !== null) {
    const options = first as { host?: string; path?: string };
    if (options.path !== undefined) return 'localhost';
    return options.host ?? 'localhost';
  }
  if (typeof first === 'string' && Number.isNaN(Number(first))) return 'localhost';
  return typeof second === 'string' ? second : 'localhost';
}

function refusal(host: string, who: string, entry: string): Error {
  return new Error(
    `integration test refused: "${who}" called ${entry} to ${host}. The suite reaches nothing outside the runner (shyden-labs/shydesk#394).`,
  );
}

type Connector = (...args: unknown[]) => unknown;

/** Replaces owner[key], a socket connect, with one that refuses any host but loopback. */
function allowLoopbackOnly(owner: object, key: string, entry: string, who: () => string): void {
  const real = Reflect.get(owner, key) as Connector;
  const guarded = function guarded(this: unknown, ...args: unknown[]): unknown {
    const host = connectHost(args);
    if (!isLoopback(host)) throw refusal(host, who(), entry);
    return Reflect.apply(real, this, args);
  };
  Object.defineProperty(owner, key, { value: guarded, writable: true, configurable: true });
}

/** Wraps fetch, net and tls so only loopback is reached; `who` names the running test. */
export function refuseOutsideNetwork(who: () => string): void {
  if (Reflect.has(globalThis, INSTALLED)) return;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const host = fetchHost(input);
    if (!isLoopback(host)) return Promise.reject(refusal(host, who(), 'fetch'));
    return realFetch(input, init);
  };
  allowLoopbackOnly(net.Socket.prototype, 'connect', 'net.Socket#connect', who);
  allowLoopbackOnly(tls, 'connect', 'tls.connect', who);
  Object.defineProperty(globalThis, INSTALLED, { value: true });
}
