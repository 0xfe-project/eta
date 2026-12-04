import { mountMcpPage } from "./mcp-servers-page";

// Settings › MCP servers over the scripted host of mcp-servers-page: a global file with
// `fake-server`, a project file with `app-server`, and one project on another machine that
// the host would refuse (so the form leaves it out).

mountMcpPage();
