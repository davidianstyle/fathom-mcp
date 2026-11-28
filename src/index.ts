#!/usr/bin/env node
import { program } from "commander";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { loadAuth } from "./auth.js";
import { createServer } from "./server.js";

program.name("fathom-mcp").description("Fathom.video MCP server for Claude Code").parse();

// The parent (Claude Code) terminates stdio MCP servers with SIGINT/SIGTERM
// during session teardown. Without these handlers gVisor (Cloud Run's sandbox)
// reports each as `Uncaught signal: 2` at ERROR severity in Cloud Logging.
const shutdown = (): never => process.exit(0);
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

const ctx = loadAuth();
// serveStdio picks the protocol era (2026-07-28 or 2025-*) from the client's opening message.
serveStdio(() => createServer(ctx));
