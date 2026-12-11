import type { UserRef } from '@/lib/api/contracts';

export interface MentionQuery {
  start: number;
  query: string;
}

export interface TextEdit {
  text: string;
  caret: number;
}

export type MentionSegment = { kind: 'text'; text: string } | { kind: 'mention'; text: string; user: UserRef };

const MAX_QUERY_LENGTH = 50;

export function activeMentionQuery(text: string, caret: number): MentionQuery | null {
  const start = text.lastIndexOf('@', caret - 1);
  if (start === -1) return null;
  if (start > 0 && !/\s/.test(text[start - 1] ?? '')) return null;
  const query = text.slice(start + 1, caret);
  if (query.length > MAX_QUERY_LENGTH || /[\n@]/.test(query) || query.startsWith(' ')) return null;
  return { start, query };
}

export function filterCandidates(candidates: UserRef[], query: string, limit = 6): UserRef[] {
  const needle = query.trim().toLocaleLowerCase();
  const matches = candidates.filter((candidate) => {
    const name = candidate.name.toLocaleLowerCase();
    return name.startsWith(needle) || name.split(/\s+/).some((part) => part.startsWith(needle));
  });
  return matches.slice(0, limit);
}

export function insertMention(text: string, mention: MentionQuery, caret: number, user: UserRef): TextEdit {
  const token = `@${user.name} `;
  const next = `${text.slice(0, mention.start)}${token}${text.slice(caret).replace(/^ /, '')}`;
  return { text: next, caret: mention.start + token.length };
}

const byLongestName = (a: UserRef, b: UserRef): number => b.name.length - a.name.length;

function isBoundary(char: string | undefined): boolean {
  return char === undefined || !/[\p{L}\p{N}_]/u.test(char);
}

function findMentionAt(text: string, index: number, users: UserRef[]): UserRef | null {
  if (text[index] !== '@' || !isBoundary(text[index - 1])) return null;
  for (const user of users) {
    const end = index + 1 + user.name.length;
    if (text.slice(index + 1, end) === user.name && isBoundary(text[end])) return user;
  }
  return null;
}

export function splitMentions(text: string, users: UserRef[]): MentionSegment[] {
  const sorted = [...users].filter((user) => user.name.length > 0).sort(byLongestName);
  const segments: MentionSegment[] = [];
  let buffer = '';
  let index = 0;
  while (index < text.length) {
    const user = findMentionAt(text, index, sorted);
    if (user) {
      if (buffer) segments.push({ kind: 'text', text: buffer });
      buffer = '';
      segments.push({ kind: 'mention', text: `@${user.name}`, user });
      index += user.name.length + 1;
    } else {
      buffer += text[index];
      index += 1;
    }
  }
  if (buffer) segments.push({ kind: 'text', text: buffer });
  return segments;
}

export function resolveMentions(text: string, candidates: UserRef[]): string[] {
  const ids = splitMentions(text, candidates).flatMap((segment) => (segment.kind === 'mention' ? [segment.user.id] : []));
  return [...new Set(ids)];
}
