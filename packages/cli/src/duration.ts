const UNIT_MS: Record<string, number> = {
  m: 60_000,
  h: 60 * 60_000,
  d: 24 * 60 * 60_000,
};

const WHOLE = /^(?:\d+[mhd])+$/;
const PART = /(\d+)([mhd])/g;

/** Parses `15m`, `1h`, `2d` or a combination such as `1h30m`. Returns milliseconds. */
export const parseDuration = (text: string): number | undefined => {
  if (!WHOLE.test(text)) {
    return undefined;
  }
  let total = 0;
  for (const [, amount, unit] of text.matchAll(PART)) {
    total += Number(amount) * (UNIT_MS[unit ?? ''] ?? 0);
  }
  return total > 0 ? total : undefined;
};
