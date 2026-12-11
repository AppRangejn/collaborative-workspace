import { describe, expect, it } from 'vitest';
import { activeMentionQuery, filterCandidates, insertMention, resolveMentions, splitMentions } from '@/components/document/mentions';

const ann = { id: 'u-ann', name: 'Ann Lee' };
const anna = { id: 'u-anna', name: 'Anna' };
const bob = { id: 'u-bob', name: 'Bob' };
const people = [ann, anna, bob];

describe('activeMentionQuery', () => {
  it('detects a query right after @', () => {
    expect(activeMentionQuery('hi @an', 6)).toEqual({ start: 3, query: 'an' });
    expect(activeMentionQuery('@', 1)).toEqual({ start: 0, query: '' });
  });

  it('ignores @ inside words, after a newline and when the caret moved before it', () => {
    expect(activeMentionQuery('mail@example', 12)).toBeNull();
    expect(activeMentionQuery('@ann\nnext', 9)).toBeNull();
    expect(activeMentionQuery('text @ann', 2)).toBeNull();
    expect(activeMentionQuery('@ ann', 5)).toBeNull();
  });
});

describe('filterCandidates', () => {
  it('matches by the start of any name part, case-insensitively', () => {
    expect(filterCandidates(people, 'an')).toEqual([ann, anna]);
    expect(filterCandidates(people, 'LEE')).toEqual([ann]);
    expect(filterCandidates(people, '')).toEqual(people);
    expect(filterCandidates(people, 'zed')).toEqual([]);
  });
});

describe('insertMention', () => {
  it('replaces the typed query with the full name and moves the caret after it', () => {
    const edit = insertMention('ping @an please', { start: 5, query: 'an' }, 8, ann);
    expect(edit.text).toBe('ping @Ann Lee please');
    expect(edit.caret).toBe('ping @Ann Lee '.length);
  });
});

describe('resolveMentions', () => {
  it('returns users whose @name is still in the text', () => {
    expect(resolveMentions('@Ann Lee and @Bob, see this', people)).toEqual(['u-ann', 'u-bob']);
  });

  it('prefers the longest name and needs a word boundary', () => {
    expect(resolveMentions('@Anna said', people)).toEqual(['u-anna']);
    expect(resolveMentions('@Bobby and x@Bob', people)).toEqual([]);
  });

  it('drops a mention once its text is deleted and deduplicates repeats', () => {
    expect(resolveMentions('thanks', people)).toEqual([]);
    expect(resolveMentions('@Bob @Bob', people)).toEqual(['u-bob']);
  });
});

describe('splitMentions', () => {
  it('splits text into plain and mention segments', () => {
    expect(splitMentions('hi @Bob!', people)).toEqual([
      { kind: 'text', text: 'hi ' },
      { kind: 'mention', text: '@Bob', user: bob },
      { kind: 'text', text: '!' },
    ]);
  });
});
