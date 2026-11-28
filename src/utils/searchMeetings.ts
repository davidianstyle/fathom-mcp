import { pruneMeetingListResponse } from "./pruneMeetings.js";

/**
 * Fathom's external API has NO search endpoint. `/meetings` accepts a `query`
 * parameter and silently ignores it — a nonsense query returns the same
 * most-recent page as an unfiltered list (verified live 2026-07-29).
 *
 * So searching has to happen here: page `/meetings` over an explicit time
 * window and match locally against the fields the list payload actually
 * carries. The result is deliberately self-describing — callers must be able
 * to tell "nothing matched in what was scanned" apart from "the scan didn't
 * reach that far back".
 */

/** The only fields a local match can see. Anything else is NOT searched. */
export const SEARCHED_FIELDS = [
  "title",
  "meeting_title",
  "calendar_invitees[].name",
  "calendar_invitees[].email",
  "recorded_by.name",
  "recorded_by.email",
] as const;

export const DEFAULT_WINDOW_DAYS = 30;
export const DEFAULT_MAX_PAGES = 10;
export const DEFAULT_LIMIT = 25;

export type FetchMeetingsPage = (args: {
  cursor?: string;
  createdAfter: string;
  createdBefore?: string;
  teams?: string[];
}) => Promise<unknown>;

export interface SearchMeetingsOptions {
  query: string;
  createdAfter?: string;
  createdBefore?: string;
  teams?: string[];
  limit?: number;
  maxPages?: number;
  /** Injectable clock so the default window is testable. */
  now?: Date;
}

export interface SearchMeetingsResult {
  query: string;
  /** Exactly what a match was tested against. */
  searched_fields: readonly string[];
  window: { created_after: string; created_before?: string };
  scan: {
    meetings_scanned: number;
    pages_fetched: number;
    /** True when the whole window was scanned; false when the page cap cut it short. */
    window_fully_scanned: boolean;
  };
  matches: unknown[];
  match_count: number;
  /** True when more matches existed than `limit` allowed. */
  matches_truncated: boolean;
  note: string;
}

export async function searchMeetings(
  fetchPage: FetchMeetingsPage,
  opts: SearchMeetingsOptions
): Promise<SearchMeetingsResult> {
  const terms = tokenize(opts.query);
  const limit = opts.limit && opts.limit > 0 ? opts.limit : DEFAULT_LIMIT;
  const maxPages = opts.maxPages && opts.maxPages > 0 ? opts.maxPages : DEFAULT_MAX_PAGES;
  const now = opts.now ?? new Date();
  const createdAfter = opts.createdAfter ?? defaultCreatedAfter(now);

  const matched: unknown[] = [];
  let scanned = 0;
  let pages = 0;
  let cursor: string | undefined;
  let exhausted = false;

  while (pages < maxPages) {
    const page = await fetchPage({
      cursor,
      createdAfter,
      createdBefore: opts.createdBefore,
      teams: opts.teams,
    });
    pages += 1;

    const items = isRecord(page) && Array.isArray(page.items) ? page.items : [];
    scanned += items.length;
    for (const item of items) {
      if (matchesAllTerms(item, terms)) matched.push(item);
    }

    const next = isRecord(page) && typeof page.next_cursor === "string" ? page.next_cursor : "";
    if (!next || items.length === 0) {
      exhausted = true;
      break;
    }
    cursor = next;
  }

  const kept = matched.slice(0, limit);
  const pruned = pruneMeetingListResponse({ items: kept }, {});
  const prunedItems = isRecord(pruned) && Array.isArray(pruned.items) ? pruned.items : kept;

  return {
    query: opts.query,
    searched_fields: SEARCHED_FIELDS,
    window: { created_after: createdAfter, created_before: opts.createdBefore },
    scan: {
      meetings_scanned: scanned,
      pages_fetched: pages,
      window_fully_scanned: exhausted,
    },
    matches: prunedItems,
    match_count: matched.length,
    matches_truncated: matched.length > kept.length,
    note: buildNote({
      matchCount: matched.length,
      scanned,
      exhausted,
      createdAfter,
      maxPages,
    }),
  };
}

function buildNote(args: {
  matchCount: number;
  scanned: number;
  exhausted: boolean;
  createdAfter: string;
  maxPages: number;
}): string {
  const coverage = args.exhausted
    ? `Scanned all ${args.scanned} meeting(s) created after ${args.createdAfter}.`
    : `Stopped at the ${args.maxPages}-page cap after ${args.scanned} meeting(s); meetings older than the ones scanned were NOT examined.`;

  const fields = `Only ${SEARCHED_FIELDS.join(", ")} are matched — transcripts and summaries are NOT searched (the Fathom API has no search endpoint).`;

  if (args.matchCount > 0) return `${coverage} ${fields}`;

  const emptyMeaning = args.exhausted
    ? "No meeting in the scanned window matched."
    : "No match found in the portion scanned — this is NOT proof the meeting does not exist; widen or shift the window (created_after / created_before) or raise max_pages.";
  return `${emptyMeaning} ${coverage} ${fields}`;
}

function defaultCreatedAfter(now: Date): string {
  const then = new Date(now.getTime() - DEFAULT_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  return then.toISOString();
}

function tokenize(query: string): string[] {
  return query
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
}

export function matchesAllTerms(item: unknown, terms: string[]): boolean {
  if (terms.length === 0) return false;
  const haystack = searchableText(item);
  return terms.every((term) => haystack.includes(term));
}

function searchableText(item: unknown): string {
  if (!isRecord(item)) return "";
  const parts: string[] = [];

  pushString(parts, item.title);
  pushString(parts, item.meeting_title);

  if (Array.isArray(item.calendar_invitees)) {
    for (const invitee of item.calendar_invitees) {
      if (!isRecord(invitee)) continue;
      pushString(parts, invitee.name);
      pushString(parts, invitee.email);
    }
  }

  if (isRecord(item.recorded_by)) {
    pushString(parts, item.recorded_by.name);
    pushString(parts, item.recorded_by.email);
  }

  return parts.join("\n").toLowerCase();
}

function pushString(parts: string[], value: unknown): void {
  if (typeof value === "string" && value) parts.push(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
