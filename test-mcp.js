import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const client = new Client({
  name: "termux-bridge-test",
  version: "1.0.0"
});

const transport = new StreamableHTTPClientTransport(
  new URL("http://127.0.0.1:3333/mcp"),
  {
    requestInit: {
      headers: { "x-api-key": process.env.MCP_TOKEN }
    }
  }
);

try {
  await client.connect(transport);
  console.log("Connected to local MCP server.");

  const tools = await client.listTools();
  console.log("\n=== DISCOVERED MCP TOOLS ===");
  for (const tool of tools.tools) console.log("-", tool.name);

  console.log("\n=== WORKSPACE LISTING ===");
  const result = await client.callTool({
    name: "list_files",
    arguments: { path: "." }
  });
  console.log(result);
} catch (error) {
  console.error("MCP TEST FAILED:", error.message);
  process.exitCode = 1;
} finally {
  await client.close();
}
