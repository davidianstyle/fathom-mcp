import { McpServer } from "@modelcontextprotocol/server";

export interface ServiceContext {
  apiKey: string;
  baseUrl: string;
}

export type RegisterTools = (server: McpServer, ctx: ServiceContext) => void;
