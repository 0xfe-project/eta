import { mountMcpPage } from "./mcp-servers-page";

// Settings › MCP servers with nothing on this host yet: the empty state's own add entry is
// the page's only one.

mountMcpPage({ servers: [] });
