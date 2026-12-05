import { isIPv4, isIPv6 } from "node:net";

/**
 * Which addresses the server may connect to on a user's behalf. Every check
 * works on the parsed bytes: a string prefix misses uppercase, uncompressed and
 * hex-form spellings of the same address.
 *
 * There is deliberately no option or environment variable that switches this off.
 */
export type AddressClass = "public" | "invalid" | "reserved";

/** `[first address, prefix length]` of every IPv4 range that is not public. */
const REFUSED_IPV4: Array<[string, number]> = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

function ipv4Bytes(ip: string): number[] {
  return ip.split(".").map(Number);
}

/** `ip` must already have passed `isIPv6`, without a zone id. */
function ipv6Bytes(ip: string): number[] {
  // The URL parser yields the canonical form: lowercase hex groups, embedded
  // dotted IPv4 converted, at most one "::".
  const canonical = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
  const [head = "", tail] = canonical.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups =
    tail === undefined
      ? left
      : [...left, ...Array(8 - left.length - right.length).fill("0"), ...right];

  return groups.flatMap((group) => {
    const value = Number.parseInt(group, 16);
    return [value >> 8, value & 0xff];
  });
}

function inRange(bytes: number[], base: number[], prefix: number): boolean {
  for (let bit = 0; bit < prefix; bit += 8) {
    const mask = (0xff << (8 - Math.min(8, prefix - bit))) & 0xff;
    const index = bit / 8;
    if ((bytes[index]! & mask) !== (base[index]! & mask)) return false;
  }
  return true;
}

function classifyIpv4(bytes: number[]): AddressClass {
  return REFUSED_IPV4.some(([base, prefix]) =>
    inRange(bytes, ipv4Bytes(base), prefix),
  )
    ? "reserved"
    : "public";
}

const matches = (bytes: number[], base: string, prefix: number) =>
  inRange(bytes, ipv6Bytes(base), prefix);

function classifyIpv6(bytes: number[]): AddressClass {
  // Forms that carry an IPv4 address are judged by that address.
  if (matches(bytes, "::ffff:0:0", 96) || matches(bytes, "64:ff9b::", 96)) {
    return classifyIpv4(bytes.slice(12));
  }

  // Only global unicast (2000::/3) is public, which refuses loopback,
  // unspecified, unique-local, link-local, site-local, multicast, discard and
  // everything unallocated without naming each.
  if (!matches(bytes, "2000::", 3)) return "reserved";

  if (matches(bytes, "2002::", 16)) return classifyIpv4(bytes.slice(2, 6));

  if (
    matches(bytes, "2001::", 23) ||
    matches(bytes, "2001:db8::", 32) ||
    matches(bytes, "3fff::", 20)
  ) {
    return "reserved";
  }

  return "public";
}

export function classifyAddress(ip: string): AddressClass {
  if (isIPv4(ip)) return classifyIpv4(ipv4Bytes(ip));

  const address = ip.split("%", 1)[0]!;
  if (isIPv6(address)) return classifyIpv6(ipv6Bytes(address));

  return "invalid";
}
