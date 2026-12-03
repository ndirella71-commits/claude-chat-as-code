import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import * as z from "zod";
import fs from "node:fs/promises";
import path from "node:path";
import { timingSafeEqual, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";

const ROOT = path.resolve(process.env.HOME, "termux-claude-bridge/workspace");
const PORT = 3333;
const pendingApprovals = new Map();
const sessions = new Map();
const MAX_FILE_SIZE = 256 * 1024;

await fs.mkdir(ROOT, { recursive: true });

function insideRoot(target) {
  const relative = path.relative(ROOT, target);
  return relative === "" ||
    (!relative.startsWith("..") && !path.isAbsolute(relative));
}

async function safeDirectory(relativePath) {
  const target = path.resolve(ROOT, relativePath || ".");
  if (!insideRoot(target)) throw new Error("Path outside workspace denied");

  const real = await fs.realpath(target);
  if (!insideRoot(real)) throw new Error("Directory escape denied");

  return real;
}

async function safeFile(relativePath, writing = false) {
  if (!relativePath || path.isAbsolute(relativePath)) {
    throw new Error("A relative file path is required");
  }

  const target = path.resolve(ROOT, relativePath);
  if (!insideRoot(target) || target === ROOT) {
    throw new Error("Path outside workspace denied");
  }

  const parent = await safeDirectory(path.dirname(relativePath));

  if (writing) {
    try {
      const stat = await fs.lstat(target);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new Error("Only regular files can be overwritten");
      }
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    return path.join(parent, path.basename(target));
  }

  const real = await fs.realpath(target);
  if (!insideRoot(real)) throw new Error("File escape denied");

  const stat = await fs.stat(real);
  if (!stat.isFile()) throw new Error("Not a regular file");

  return real;
}

function createServer() {
  const server = new McpServer({
    name: "termux-claude-bridge",
    version: "0.1.0"
  });

  server.registerTool(
    "list_files",
    {
      description: "List files and directories inside the Termux workspace.",
      inputSchema: {
        path: z.string().default(".")
      }
    },
    async ({ path: relativePath }) => {
      const directory = await safeDirectory(relativePath);
      const entries = await fs.readdir(directory, { withFileTypes: true });

      const result = entries.map(entry => ({
        name: entry.name,
        type: entry.isDirectory() ? "directory" :
              entry.isFile() ? "file" : "other"
      }));

      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }]
      };
    }
  );

  server.registerTool(
    "read_file",
    {
      description: "Read a UTF-8 text file inside the workspace.",
      inputSchema: {
        path: z.string()
      }
    },
    async ({ path: relativePath }) => {
      const file = await safeFile(relativePath);
      const stat = await fs.stat(file);

      if (stat.size > MAX_FILE_SIZE) {
        throw new Error("File exceeds 256 KB limit");
      }

      const content = await fs.readFile(file, "utf8");

      return {
        content: [{ type: "text", text: content }]
      };
    }
  );

  server.registerTool(
    "write_file",
    {
      description: "Create or replace a UTF-8 text file inside the workspace.",
      inputSchema: {
        path: z.string(),
        content: z.string().max(MAX_FILE_SIZE)
      }
    },
    async ({ path: relativePath, content }) => {
      const file = await safeFile(relativePath, true);
      await fs.writeFile(file, content, {
        encoding: "utf8",
        flag: "w"
      });

      return {
        content: [{
          type: "text",
          text: `Successfully wrote ${relativePath} (${Buffer.byteLength(content)} bytes)`
        }]
      };
    }
  );


  server.registerTool(
    "run_command",
    {
      description:
        "Request execution of a shell command on Termux. " +
        "The phone owner must explicitly approve each command locally.",
      inputSchema: {
        command: z.string().min(1).max(4000),
        cwd: z.string().default("."),
        timeout: z.number().int().min(1000).max(60000).default(30000)
      }
    },
    async ({ command, cwd: relativePath, timeout }) => {
      const directory = await safeDirectory(relativePath);
      const id = randomUUID().slice(0, 8);

      const approved = await new Promise(resolve => {
        const timer = setTimeout(() => {
          pendingApprovals.delete(id);
          resolve(false);
        }, 120000);

        pendingApprovals.set(id, {
          id,
          command,
          cwd: relativePath,
          resolve,
          timer
        });
      });

      if (!approved) {
        return {
          isError: true,
          content: [{
            type: "text",
            text: `Command ${id} was rejected or approval timed out.`
          }]
        };
      }

      const result = await new Promise((resolve, reject) => {
        const child = spawn("sh", ["-lc", command], {
          cwd: directory,
          env: process.env,
          stdio: ["ignore", "pipe", "pipe"]
        });

        let stdout = "";
        let stderr = "";
        let timedOut = false;
        const maxOutput = 20 * 1024;

        const collect = (current, chunk) => {
          const remaining = maxOutput - Buffer.byteLength(current);
          if (remaining <= 0) return current;
          return current + chunk.toString("utf8").slice(0, remaining);
        };

        child.stdout.on("data", chunk => {
          stdout = collect(stdout, chunk);
        });

        child.stderr.on("data", chunk => {
          stderr = collect(stderr, chunk);
        });

        const timer = setTimeout(() => {
          timedOut = true;
          child.kill("SIGTERM");
          setTimeout(() => child.kill("SIGKILL"), 1500).unref();
        }, timeout);

        child.on("error", error => {
          clearTimeout(timer);
          reject(error);
        });

        child.on("close", code => {
          clearTimeout(timer);
          resolve({
            stdout,
            stderr,
            exitCode: code,
            timedOut,
            outputTruncated:
              Buffer.byteLength(stdout) >= maxOutput ||
              Buffer.byteLength(stderr) >= maxOutput
          });
        });
      });

      return {
        content: [{
          type: "text",
          text: JSON.stringify(result, null, 2)
        }]
      };
    }
  );

  server.registerTool(
    "start_process",
    {
      description: "Start a persistent shell process in the workspace. Requires local approval.",
      inputSchema: {
        command: z.string().min(1).max(4000),
        cwd: z.string().default(".")
      }
    },
    async ({ command, cwd }) => {
      const directory = await safeDirectory(cwd);

      if ([...sessions.values()].filter(s => s.running).length >= 8) {
        throw new Error("Maximum of 8 running processes reached.");
      }

      const id = randomUUID().slice(0, 12);

      const approved = await new Promise(resolve => {
        const timer = setTimeout(() => {
          pendingApprovals.delete(id);
          resolve(false);
        }, 120000);

        pendingApprovals.set(id, {
          id,
          command: `[START PROCESS] ${command}`,
          cwd,
          resolve,
          timer
        });
      });

      if (!approved) {
        return {
          isError: true,
          content: [{ type: "text", text: "Process start rejected or approval expired." }]
        };
      }

      const child = spawn("sh", ["-lc", command], {
        cwd: directory,
        env: process.env,
        stdio: ["pipe", "pipe", "pipe"],
        detached: true
      });

      const session = {
        id,
        command,
        cwd,
        child,
        output: "",
        truncated: false,
        running: true,
        exitCode: null,
        signal: null
      };

      sessions.set(id, session);

      const append = chunk => {
        session.output += chunk.toString("utf8");
        if (session.output.length > 65536) {
          session.output = session.output.slice(-65536);
          session.truncated = true;
        }
      };

      child.stdout.on("data", append);
      child.stderr.on("data", chunk => append(Buffer.from("[stderr] ").toString() + chunk.toString("utf8")));

      child.on("error", error => {
        session.output += `\nProcess error: ${error.message}`;
        session.running = false;
      });

      child.on("close", (code, signal) => {
        session.running = false;
        session.exitCode = code;
        session.signal = signal;
      });

      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            processId: id,
            status: "started",
            command,
            cwd
          }, null, 2)
        }]
      };
    }
  );

  server.registerTool(
    "process_output",
    {
      description: "Read buffered output and status of a persistent process.",
      inputSchema: {
        processId: z.string().min(1)
      }
    },
    async ({ processId }) => {
      const session = sessions.get(processId);
      if (!session) throw new Error("Unknown process ID.");

      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            processId,
            running: session.running,
            exitCode: session.exitCode,
            signal: session.signal,
            output: session.output,
            outputTruncated: session.truncated
          }, null, 2)
        }]
      };
    }
  );

  server.registerTool(
    "write_stdin",
    {
      description: "Send input to a persistent process. Each input requires local approval.",
      inputSchema: {
        processId: z.string().min(1),
        input: z.string().max(8192)
      }
    },
    async ({ processId, input }) => {
      const session = sessions.get(processId);
      if (!session || !session.running) {
        throw new Error("Process is not running.");
      }

      const approvalId = randomUUID().slice(0, 8);

      const approved = await new Promise(resolve => {
        const timer = setTimeout(() => {
          pendingApprovals.delete(approvalId);
          resolve(false);
        }, 120000);

        pendingApprovals.set(approvalId, {
          id: approvalId,
          command: `[INPUT TO PROCESS ${processId}] ${JSON.stringify(input)}`,
          cwd: session.cwd,
          resolve,
          timer
        });
      });

      if (!approved) {
        return {
          isError: true,
          content: [{ type: "text", text: "Input rejected or approval expired." }]
        };
      }

      if (!session.running || !session.child.stdin.writable) {
        throw new Error("Process stdin is no longer available.");
      }

      session.child.stdin.write(input);

      return {
        content: [{ type: "text", text: `Input sent to process ${processId}.` }]
      };
    }
  );

  server.registerTool(
    "stop_process",
    {
      description: "Stop a persistent process owned by this MCP server.",
      inputSchema: {
        processId: z.string().min(1)
      }
    },
    async ({ processId }) => {
      const session = sessions.get(processId);
      if (!session) throw new Error("Unknown process ID.");

      if (!session.child.pid) {
        throw new Error("Process has no valid PID.");
      }

      const approvalId = randomUUID().slice(0, 8);

      const approved = await new Promise(resolve => {
        const timer = setTimeout(() => {
          pendingApprovals.delete(approvalId);
          resolve(false);
        }, 120000);

        pendingApprovals.set(approvalId, {
          id: approvalId,
          command: `[STOP PROCESS] ${session.command}`,
          cwd: session.cwd,
          resolve,
          timer
        });
      });

      if (!approved) {
        return {
          isError: true,
          content: [{
            type: "text",
            text: "Process stop rejected or approval expired."
          }]
        };
      }

      const groupId = -session.child.pid;

      try {
        process.kill(groupId, "SIGTERM");
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }

      const closed = await new Promise(resolve => {
        if (!session.running) return resolve(true);

        const timer = setTimeout(() => {
          session.child.removeListener("close", onClose);
          resolve(false);
        }, 5000);

        const onClose = () => {
          clearTimeout(timer);
          resolve(true);
        };

        session.child.once("close", onClose);
      });

      let forceKilled = false;

      if (!closed) {
        try {
          process.kill(groupId, "SIGKILL");
          forceKilled = true;
        } catch (error) {
          if (error.code !== "ESRCH") throw error;
        }

        await new Promise(resolve => {
          if (!session.running) return resolve();

          const timer = setTimeout(() => {
            session.child.removeListener("close", onClose);
            resolve();
          }, 2000);

          const onClose = () => {
            clearTimeout(timer);
            resolve();
          };

          session.child.once("close", onClose);
        });
      }

      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            processId,
            running: session.running,
            signal: session.signal,
            forceKilled,
            message: session.running
              ? "Termination signals sent, but process closure was not confirmed."
              : "Process leader closed."
          }, null, 2)
        }]
      };
    }
  );

  return server;
}

const TOKEN = process.env.MCP_TOKEN;

if (!TOKEN || TOKEN.length < 64) {
  throw new Error("MCP_TOKEN missing or invalid. Check .env");
}

const expectedToken = Buffer.from(TOKEN);

const ADMIN_TOKEN = process.env.ADMIN_TOKEN;

if (!ADMIN_TOKEN || ADMIN_TOKEN.length < 64) {
  throw new Error("ADMIN_TOKEN missing or invalid. Check .env");
}

const expectedAdminToken = Buffer.from(ADMIN_TOKEN);

const app = createMcpExpressApp({ host: "127.0.0.1" });

app.use("/mcp", (req, res, next) => {
  const supplied = Buffer.from(req.get("x-api-key") || "");

  if (
    supplied.length !== expectedToken.length ||
    !timingSafeEqual(supplied, expectedToken)
  ) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  next();
});

app.get("/health", (_req, res) => {
  res.json({
    status: "online",
    server: "termux-claude-bridge",
    workspace: ROOT
  });
});

app.post("/mcp", async (req, res) => {
  const server = createServer();

  try {
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined
    });

    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);

    res.on("close", () => {
      transport.close();
      server.close();
    });
  } catch (error) {
    console.error("MCP error:", error);

    if (!res.headersSent) {
      res.status(500).json({
        error: "MCP request failed"
      });
    }

    await server.close();
  }
});


app.use("/admin", (req, res, next) => {
  const supplied = Buffer.from(req.get("x-api-key") || "");

  if (
    supplied.length !== expectedAdminToken.length ||
    !timingSafeEqual(supplied, expectedAdminToken)
  ) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  next();
});

app.get("/admin/pending", (_req, res) => {
  res.json([...pendingApprovals.values()].map(item => ({
    id: item.id,
    command: item.command,
    cwd: item.cwd
  })));
});

app.post("/admin/approve/:id", (req, res) => {
  const item = pendingApprovals.get(req.params.id);
  if (!item) return res.status(404).json({ error: "Request not found" });

  clearTimeout(item.timer);
  pendingApprovals.delete(item.id);
  item.resolve(true);

  res.json({ status: "approved", id: item.id });
});

app.post("/admin/reject/:id", (req, res) => {
  const item = pendingApprovals.get(req.params.id);
  if (!item) return res.status(404).json({ error: "Request not found" });

  clearTimeout(item.timer);
  pendingApprovals.delete(item.id);
  item.resolve(false);

  res.json({ status: "rejected", id: item.id });
});

app.listen(PORT, "127.0.0.1", () => {
  console.log("--------------------------------");
  console.log("  TERMUX CLAUDE BRIDGE ONLINE");
  console.log("--------------------------------");
  console.log(`MCP: http://127.0.0.1:${PORT}/mcp`);
  console.log(`Workspace: ${ROOT}`);
  console.log("Localhost only. No public access.");
});
