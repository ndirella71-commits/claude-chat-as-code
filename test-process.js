import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const client = new Client({
  name: "process-test",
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

  const tools = await client.listTools();

  console.log("=== AVAILABLE TOOLS ===");
  console.log(tools.tools.map(t => t.name).join("\n"));

  console.log("\n=== STARTING PERSISTENT PROCESS ===");

  const started = await client.callTool({
    name: "start_process",
    arguments: {
      command: "while true; do echo 'Termux heartbeat'; sleep 2; done",
      cwd: "."
    }
  });

  console.log(started);

  const data = JSON.parse(started.content[0].text);
  const id = data.processId;

  await new Promise(resolve => setTimeout(resolve, 2500));

  console.log("\n=== PROCESS OUTPUT ===");

  const output = await client.callTool({
    name: "process_output",
    arguments: { processId: id }
  });

  console.log(output);

  console.log("\n=== STOPPING PROCESS ===");

  console.log(await client.callTool({
    name: "stop_process",
    arguments: { processId: id }
  }));

} catch (error) {
  console.error("TEST FAILED:", error);
} finally {
  await client.close();
}
