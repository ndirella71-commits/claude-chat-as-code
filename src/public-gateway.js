
import http from "node:http";

const PORT = 3334;
const BACKEND_PORT = 3333;

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");

  if (url.pathname !== "/mcp" || req.method !== "POST") {
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Not found" }));
    return;
  }

  const headers = {
    ...req.headers,
    host: `127.0.0.1:${BACKEND_PORT}`
  };

  delete headers.connection;
  delete headers["keep-alive"];
  delete headers["proxy-connection"];

  const proxy = http.request({
    hostname: "127.0.0.1",
    port: BACKEND_PORT,
    path: "/mcp",
    method: "POST",
    headers
  }, backend => {
    res.writeHead(backend.statusCode, backend.headers);

    backend.on("error", error => {
      console.error("Backend response error:", error.message);
      res.destroy(error);
    });

    backend.pipe(res);
  });

  proxy.setTimeout(0);

  proxy.on("error", error => {
    console.error("Gateway error:", error.message);

    if (!res.headersSent) {
      res.writeHead(502, {
        "Content-Type": "application/json"
      });
      res.end(JSON.stringify({ error: "MCP backend unavailable" }));
    } else {
      res.destroy(error);
    }
  });

  req.on("aborted", () => proxy.destroy());

  req.pipe(proxy);
});

// Allow long-running requests and responses.
server.requestTimeout = 0;
server.timeout = 0;
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;

server.listen(PORT, "127.0.0.1", () => {
  console.log("MCP PUBLIC GATEWAY READY");
  console.log(`Listening on 127.0.0.1:${PORT}`);
  console.log("Long-request timeouts disabled.");
});
