const MAX_TERMS = 8;
const START = '[[hl]]';
const STOP = '[[/hl]]';

export const HEADLINE_OPTIONS = `StartSel=${START}, StopSel=${STOP}, MaxFragments=2, MaxWords=18, MinWords=6, FragmentDelimiter=" … "`;

export function buildTsQuery(input: string): string | null {
  const terms = input.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)?.slice(0, MAX_TERMS) ?? [];
  if (terms.length === 0) return null;
  return terms.map((term, index) => (index === terms.length - 1 ? `${term}:*` : term)).join(' & ');
}

export function parseHeadline(headline: string): { text: string; highlight: boolean }[] {
  const segments: { text: string; highlight: boolean }[] = [];
  let rest = headline;
  while (rest.length > 0) {
    const start = rest.indexOf(START);
    if (start === -1) {
      segments.push({ text: rest, highlight: false });
      break;
    }
    if (start > 0) segments.push({ text: rest.slice(0, start), highlight: false });
    const stop = rest.indexOf(STOP, start + START.length);
    const end = stop === -1 ? rest.length : stop;
    segments.push({ text: rest.slice(start + START.length, end), highlight: true });
    rest = stop === -1 ? '' : rest.slice(stop + STOP.length);
  }
  return segments.filter((segment) => segment.text.length > 0);
}
