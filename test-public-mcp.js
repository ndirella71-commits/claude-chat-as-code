import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const endpoint = process.env.MCP_URL;
const token = process.env.MCP_TOKEN;

if (!endpoint || !token) {
  console.error("Set MCP_URL and MCP_TOKEN before running this test.");
  process.exit(1);
}

const client = new Client({
  name: "termux-public-test",
  version: "1.0.0"
});

const transport = new StreamableHTTPClientTransport(
  new URL(endpoint),
  {
    requestInit: {
      headers: { "x-api-key": token }
    }
  }
);

try {
  console.log("Connecting to:", endpoint);
  await client.connect(transport);
  console.log("CONNECTED!");

  const result = await client.listTools();
  console.log("\n=== PUBLICLY DISCOVERED TOOLS ===");
  for (const tool of result.tools) console.log("-", tool.name);
} catch (error) {
  console.error("PUBLIC MCP TEST FAILED:", error.message);
  process.exitCode = 1;
} finally {
  await client.close();
}
