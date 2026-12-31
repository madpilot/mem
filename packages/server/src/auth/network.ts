import { isIPv4, isIPv6 } from 'node:net';

const MAPPED_IPV4 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;

const IPV6_GROUPS = 8;
const NETWORK_GROUPS = 4;

/**
 * The address as mem records it. An IPv4 client reaching a dual-stack socket shows up as an
 * IPv4-mapped IPv6 address, which is turned back into plain IPv4.
 */
export const normaliseIp = (ip: string): string => MAPPED_IPV4.exec(ip)?.[1] ?? ip;

const groupsOf = (part: string): Array<string> => {
  if (part === '') {
    return [];
  }
  // An embedded IPv4 address, such as the end of 64:ff9b::192.0.2.1, fills two groups.
  return part.split(':').flatMap((group) => (isIPv4(group) ? ['0', '0'] : [group]));
};

/**
 * The network a client's address belongs to, which rate limits and lockouts count by. An IPv6
 * address counts as its /64, because anyone given a /64 can use every address in it. This must
 * match the `client_network` function in the database.
 */
export const clientNetwork = (ip: string): string => {
  const address = normaliseIp(ip).split('%')[0] ?? '';
  if (!isIPv6(address)) {
    return address;
  }
  const [head = '', tail] = address.split('::');
  const leading = groupsOf(head);
  const trailing = tail === undefined ? [] : groupsOf(tail);
  const missing = IPV6_GROUPS - leading.length - trailing.length;
  const groups = [...leading, ...Array<string>(missing).fill('0'), ...trailing];
  const prefix = groups
    .slice(0, NETWORK_GROUPS)
    .map((group) => Number.parseInt(group, 16).toString(16))
    .join(':');
  return `${prefix}::/64`;
};
