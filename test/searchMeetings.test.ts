import { describe, expect, it, vi } from "vitest";
import {
  searchMeetings,
  SEARCHED_FIELDS,
  DEFAULT_WINDOW_DAYS,
  type FetchMeetingsPage,
} from "../src/utils/searchMeetings.js";

function meeting(overrides: Record<string, unknown> = {}) {
  return {
    title: "Product team huddle",
    meeting_title: "Product team huddle",
    recording_id: 1,
    created_at: "2026-07-28T17:50:59Z",
    url: "https://fathom.video/calls/1",
    meeting_type: null,
    calendar_invitees: [
      { name: "Ada Lovelace", email: "ada@example.com", is_external: false },
    ],
    recorded_by: { name: "Ada Lovelace", email: "ada@example.com" },
    ...overrides,
  };
}

/**
 * Models the REAL Fathom `/meetings` endpoint, which accepts a `query`
 * parameter and silently ignores it: every call returns the same most-recent
 * page regardless of what was asked for (verified live 2026-07-29).
 */
function ignoringApi(items: unknown[], nextCursor?: string): FetchMeetingsPage {
  return vi.fn(async () => ({ items, next_cursor: nextCursor, limit: items.length }));
}

const RECENT = [
  meeting({ recording_id: 1, title: "Product team huddle" }),
  meeting({ recording_id: 2, title: "Firm Health" }),
  meeting({
    recording_id: 3,
    title: "Clinician Visit (Follow-up)",
    calendar_invitees: [{ name: "Grace Hopper", email: "grace@example.com" }],
    recorded_by: { name: "Grace Hopper", email: "grace@example.com" },
  }),
];

describe("searchMeetings", () => {
  it("returns nothing for a term that matches no meeting, even though the API returns recent meetings anyway", async () => {
    // The regression: the old tool forwarded `query` to /meetings and returned
    // the response verbatim, so this produced the three recent meetings as
    // "search results" for a term that appears nowhere in them.
    const fetchPage = ignoringApi(RECENT);

    const result = await searchMeetings(fetchPage, { query: "zzzzqqqxnonexistentterm12345" });

    expect(result.matches).toEqual([]);
    expect(result.match_count).toBe(0);
    expect(result.scan.meetings_scanned).toBe(3);
  });

  it("never returns an item that does not contain the term", async () => {
    const fetchPage = ignoringApi(RECENT);

    const result = await searchMeetings(fetchPage, { query: "clinician" });

    expect(result.match_count).toBe(1);
    expect(result.matches).toHaveLength(1);
    for (const item of result.matches as Array<Record<string, unknown>>) {
      expect(String(item.title).toLowerCase()).toContain("clinician");
    }
  });

  it("matches on participant name and email as well as title", async () => {
    const byName = await searchMeetings(ignoringApi(RECENT), { query: "Grace Hopper" });
    expect(byName.match_count).toBe(1);

    const byEmail = await searchMeetings(ignoringApi(RECENT), { query: "grace@example.com" });
    expect(byEmail.match_count).toBe(1);
  });

  it("requires every term to match", async () => {
    const fetchPage = ignoringApi(RECENT);

    const result = await searchMeetings(fetchPage, { query: "huddle firmhealth" });

    expect(result.match_count).toBe(0);
  });

  it("never sends a `query` parameter to the API", async () => {
    const fetchPage = ignoringApi(RECENT);

    await searchMeetings(fetchPage, { query: "anything" });

    const call = (fetchPage as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call).not.toHaveProperty("query");
    expect(JSON.stringify(call)).not.toContain("anything");
  });

  it("defaults to a bounded window and reports it", async () => {
    const now = new Date("2026-07-29T00:00:00Z");
    const fetchPage = ignoringApi(RECENT);

    const result = await searchMeetings(fetchPage, { query: "huddle", now });

    const expected = new Date(now.getTime() - DEFAULT_WINDOW_DAYS * 86_400_000).toISOString();
    expect(result.window.created_after).toBe(expected);
    const call = (fetchPage as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.createdAfter).toBe(expected);
  });

  it("reports the fields it actually searched, and not the ones it does not", async () => {
    const result = await searchMeetings(ignoringApi(RECENT), { query: "huddle" });

    expect(result.searched_fields).toEqual(SEARCHED_FIELDS);
    expect(result.searched_fields).not.toContain("transcript");
    expect(result.searched_fields).not.toContain("default_summary");
    expect(result.note).toMatch(/transcripts and summaries are NOT searched/i);
  });

  it("distinguishes an exhausted scan from a truncated one", async () => {
    const exhausted = await searchMeetings(ignoringApi(RECENT), { query: "nothingmatches" });
    expect(exhausted.scan.window_fully_scanned).toBe(true);
    expect(exhausted.note).toMatch(/No meeting in the scanned window matched/);

    // Endless pagination: the cap stops the scan before the window is covered.
    const truncated = await searchMeetings(ignoringApi(RECENT, "cursor-next"), {
      query: "nothingmatches",
      maxPages: 2,
    });
    expect(truncated.scan.window_fully_scanned).toBe(false);
    expect(truncated.scan.pages_fetched).toBe(2);
    expect(truncated.note).toMatch(/NOT proof the meeting does not exist/);
  });

  it("follows the pagination cursor across pages", async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce({ items: [meeting({ recording_id: 1, title: "Kickoff" })], next_cursor: "c2" })
      .mockResolvedValueOnce({ items: [meeting({ recording_id: 2, title: "Kickoff retro" })] });

    const result = await searchMeetings(fetchPage as unknown as FetchMeetingsPage, { query: "kickoff" });

    expect(result.scan.pages_fetched).toBe(2);
    expect(result.match_count).toBe(2);
    expect(fetchPage.mock.calls[1][0].cursor).toBe("c2");
  });

  it("prunes matched meetings to the compact shape", async () => {
    const result = await searchMeetings(ignoringApi(RECENT), { query: "clinician" });

    const [item] = result.matches as Array<Record<string, unknown>>;
    expect(item).toHaveProperty("recording_id");
    expect(item).not.toHaveProperty("share_url");
    expect(item.calendar_invitees).toEqual([{ name: "Grace Hopper", email: "grace@example.com" }]);
  });

  it("caps returned matches at the limit and flags the truncation", async () => {
    const many = Array.from({ length: 5 }, (_, i) => meeting({ recording_id: i, title: "Standup" }));

    const result = await searchMeetings(ignoringApi(many), { query: "standup", limit: 2 });

    expect(result.matches).toHaveLength(2);
    expect(result.match_count).toBe(5);
    expect(result.matches_truncated).toBe(true);
  });

  it("matches nothing for an empty query rather than returning everything", async () => {
    const result = await searchMeetings(ignoringApi(RECENT), { query: "   " });

    expect(result.match_count).toBe(0);
  });
});
