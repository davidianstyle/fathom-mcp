import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { ServiceContext } from "../../types.js";
import { textResult } from "../../utils/formatting.js";
import { fathomFetch } from "../../utils/api.js";

export function registerTeamsTools(server: McpServer, ctx: ServiceContext): void {
  server.registerTool(
    "fathom_list_teams",
    {
      description: "List all accessible teams",
      inputSchema: z.object({
        cursor: z.string().optional().describe("Pagination cursor"),
      }),
    },
    async ({ cursor }) => {
      const params: Record<string, string | undefined> = {};
      if (cursor) params.cursor = cursor;

      const res = await fathomFetch(ctx, "/teams", { params });
      return textResult(res);
    }
  );

  server.registerTool(
    "fathom_list_team_members",
    {
      description: "List members of a team",
      inputSchema: z.object({
        team: z.string().describe("Team ID"),
        cursor: z.string().optional().describe("Pagination cursor"),
      }),
    },
    async ({ team, cursor }) => {
      const params: Record<string, string | undefined> = { team };
      if (cursor) params.cursor = cursor;

      const res = await fathomFetch(ctx, "/team_members", { params });
      return textResult(res);
    }
  );
}
