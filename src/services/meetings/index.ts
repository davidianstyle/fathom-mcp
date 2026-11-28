import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { ServiceContext } from "../../types.js";
import { textResult } from "../../utils/formatting.js";
import { fathomFetch } from "../../utils/api.js";
import { pruneMeetingListResponse } from "../../utils/pruneMeetings.js";
import {
  searchMeetings,
  DEFAULT_LIMIT,
  DEFAULT_MAX_PAGES,
  DEFAULT_WINDOW_DAYS,
} from "../../utils/searchMeetings.js";

export function registerMeetingsTools(server: McpServer, ctx: ServiceContext): void {
  server.registerTool(
    "fathom_list_meetings",
    {
      description: "List meetings with optional filters",
      inputSchema: z.object({
        created_after: z
          .string()
          .optional()
          .describe("ISO 8601 datetime — only meetings created after this"),
        created_before: z
          .string()
          .optional()
          .describe("ISO 8601 datetime — only meetings created before this"),
        recorded_by: z.array(z.string()).optional().describe("Filter by recorder email addresses"),
        teams: z.array(z.string()).optional().describe("Filter by team IDs"),
        calendar_invitees_domains: z
          .array(z.string())
          .optional()
          .describe("Filter by invitee email domains"),
        calendar_invitees_domains_type: z
          .enum(["include", "exclude"])
          .optional()
          .describe("Whether to include or exclude the specified domains"),
        include_summary: z.boolean().optional().describe("Include AI summary in response"),
        include_transcript: z.boolean().optional().describe("Include transcript in response"),
        include_action_items: z.boolean().optional().describe("Include action items in response"),
        include_crm_matches: z.boolean().optional().describe("Include CRM matches in response"),
        cursor: z.string().optional().describe("Pagination cursor"),
        include_raw: z
          .boolean()
          .optional()
          .describe("Return the full, unpruned API response instead of the compact default"),
      }),
    },
    async (params) => {
      const queryParams: Record<string, string | string[] | undefined> = {};
      if (params.created_after) queryParams.created_after = params.created_after;
      if (params.created_before) queryParams.created_before = params.created_before;
      if (params.recorded_by) queryParams["recorded_by[]"] = params.recorded_by;
      if (params.teams) queryParams["teams[]"] = params.teams;
      if (params.calendar_invitees_domains)
        queryParams["calendar_invitees_domains[]"] = params.calendar_invitees_domains;
      if (params.calendar_invitees_domains_type)
        queryParams.calendar_invitees_domains_type = params.calendar_invitees_domains_type;
      if (params.include_summary) queryParams.include_summary = "true";
      if (params.include_transcript) queryParams.include_transcript = "true";
      if (params.include_action_items) queryParams.include_action_items = "true";
      if (params.include_crm_matches) queryParams.include_crm_matches = "true";
      if (params.cursor) queryParams.cursor = params.cursor;

      const res = await fathomFetch(ctx, "/meetings", { params: queryParams });

      if (params.include_raw) {
        return textResult(res);
      }

      const pruned = pruneMeetingListResponse(res, {
        includeActionItems: params.include_action_items,
        includeTranscript: params.include_transcript,
        includeSummary: params.include_summary,
        includeCrmMatches: params.include_crm_matches,
      });
      return textResult(pruned);
    }
  );

  server.registerTool(
    "fathom_search_meetings",
    {
      description: [
        "Find meetings by TITLE or PARTICIPANT (invitee/recorder name or email) within a bounded time window.",
        "The Fathom API has no search endpoint, so matching is done client-side over paged /meetings results:",
        "transcripts, summaries, action items and highlights are NOT searched.",
        "All whitespace-separated terms must match (case-insensitive substring).",
        `Coverage is bounded by the window (default: last ${DEFAULT_WINDOW_DAYS} days) and by max_pages (default ${DEFAULT_MAX_PAGES}).`,
        "Check scan.window_fully_scanned in the result: when it is false, an empty match list means 'not found in what was scanned', not 'does not exist'.",
      ].join(" "),
      inputSchema: z.object({
        query: z
          .string()
          .describe("Terms to match against meeting title and participant names/emails"),
        created_after: z
          .string()
          .optional()
          .describe(
            `ISO 8601 datetime — start of the search window (default: ${DEFAULT_WINDOW_DAYS} days ago)`
          ),
        created_before: z
          .string()
          .optional()
          .describe("ISO 8601 datetime — end of the search window"),
        teams: z.array(z.string()).optional().describe("Filter by team IDs"),
        limit: z.number().optional().describe(`Max matches to return (default ${DEFAULT_LIMIT})`),
        max_pages: z
          .number()
          .optional()
          .describe(
            `Max /meetings pages to scan (default ${DEFAULT_MAX_PAGES}); raise to search further back`
          ),
      }),
    },
    async ({ query, created_after, created_before, teams, limit, max_pages }) => {
      const result = await searchMeetings(
        ({ cursor, createdAfter, createdBefore, teams: teamIds }) => {
          const params: Record<string, string | string[] | undefined> = {
            created_after: createdAfter,
          };
          if (createdBefore) params.created_before = createdBefore;
          if (teamIds) params["teams[]"] = teamIds;
          if (cursor) params.cursor = cursor;
          return fathomFetch(ctx, "/meetings", { params });
        },
        {
          query,
          createdAfter: created_after,
          createdBefore: created_before,
          teams,
          limit,
          maxPages: max_pages,
        }
      );
      return textResult(result);
    }
  );

  server.registerTool(
    "fathom_get_summary",
    {
      description: "Get AI-generated meeting summary",
      inputSchema: z.object({
        recording_id: z.string().describe("Recording ID"),
      }),
    },
    async ({ recording_id }) => {
      const res = await fathomFetch(ctx, `/recordings/${recording_id}/summary`);
      return textResult(res);
    }
  );

  server.registerTool(
    "fathom_get_transcript",
    {
      description: "Get full timestamped transcript of a meeting",
      inputSchema: z.object({
        recording_id: z.string().describe("Recording ID"),
      }),
    },
    async ({ recording_id }) => {
      const res = await fathomFetch(ctx, `/recordings/${recording_id}/transcript`);
      return textResult(res);
    }
  );

  server.registerTool(
    "fathom_meeting_stats",
    {
      description: "Get meeting analytics and statistics",
      inputSchema: z.object({
        created_after: z.string().optional().describe("ISO 8601 datetime"),
        created_before: z.string().optional().describe("ISO 8601 datetime"),
        teams: z.array(z.string()).optional().describe("Filter by team IDs"),
      }),
    },
    async ({ created_after, created_before, teams }) => {
      const params: Record<string, string | string[] | undefined> = {};
      if (created_after) params.created_after = created_after;
      if (created_before) params.created_before = created_before;
      if (teams) params["teams[]"] = teams;

      const res = await fathomFetch(ctx, "/meetings", { params });
      return textResult(res);
    }
  );

  server.registerTool(
    "fathom_participant_stats",
    {
      description: "Get analytics about meeting participants and recorders",
      inputSchema: z.object({
        created_after: z.string().optional().describe("ISO 8601 datetime"),
        created_before: z.string().optional().describe("ISO 8601 datetime"),
        limit: z.number().optional().describe("Max results"),
      }),
    },
    async ({ created_after, created_before, limit }) => {
      const params: Record<string, string | string[] | undefined> = {};
      if (created_after) params.created_after = created_after;
      if (created_before) params.created_before = created_before;
      if (limit) params.limit = String(limit);

      const res = await fathomFetch(ctx, "/meetings", { params });
      return textResult(res);
    }
  );
}
