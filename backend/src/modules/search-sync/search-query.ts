const MAX_TERMS = 8;
export const MIN_PREFIX_LENGTH = 3;
/** Shorter words have too few trigrams for word_similarity to tell word forms from unrelated words. */
export const MIN_TRIGRAM_LENGTH = 4;
/** Text search configuration created by the `search_word_forms` migration: "simple" + unaccent. */
export const SEARCH_CONFIG = 'simple_unaccent';
export const HEADLINE_SOURCE_CHARS = 4000;
const START = '[[hl]]';
const STOP = '[[/hl]]';

export const HEADLINE_OPTIONS = `StartSel=${START}, StopSel=${STOP}, MaxFragments=2, MaxWords=18, MinWords=6, FragmentDelimiter=" … "`;

export interface SearchTerm {
  /** tsquery for the word as typed, as a prefix ("докум" finds "документ"). */
  prefix: string;
  /** The word for trigram matching of other forms ("документи" finds "документ"), or null when too short. */
  trigram: string | null;
  /** tsquery used for ranking and highlighting: the prefix, or also a shorter stem when the word is long enough. */
  loose: string;
}

/**
 * Splits user input into words. Only letters and digits survive, so nothing the user types can inject tsquery
 * operators; every word must match (AND), either as a prefix or as a trigram word form.
 */
export function searchTerms(input: string): SearchTerm[] {
  const words = input.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)?.slice(0, MAX_TERMS) ?? [];
  return words.map((word) => {
    const prefix = word.length >= MIN_PREFIX_LENGTH ? `${word}:*` : word;
    if (word.length < MIN_TRIGRAM_LENGTH) return { prefix, trigram: null, loose: prefix };
    // Dropping the last two letters approximates the word stem, so "документи" also highlights "документ".
    const stem = word.slice(0, Math.max(MIN_PREFIX_LENGTH, word.length - 2));
    return { prefix, trigram: word, loose: `(${prefix} | ${stem}:*)` };
  });
}

/** All words as prefixes, joined with AND (the strict full-text part of the query). */
export function buildTsQuery(input: string): string | null {
  const terms = searchTerms(input);
  return terms.length === 0 ? null : terms.map((term) => term.prefix).join(' & ');
}

/** Any word form, joined with OR: ranks and highlights documents found by either kind of match. */
export function buildLooseTsQuery(terms: readonly SearchTerm[]): string {
  return terms.map((term) => term.loose).join(' | ');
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
