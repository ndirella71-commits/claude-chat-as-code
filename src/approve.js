const BASE = "http://127.0.0.1:3333";
const TOKEN = process.env.ADMIN_TOKEN;

if (!TOKEN) {
  throw new Error("ADMIN_TOKEN missing. Run with --env-file=.env");
}

async function request(endpoint, method = "GET") {
  const response = await fetch(BASE + endpoint, {
    method,
    headers: { "x-api-key": TOKEN }
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(JSON.stringify(data));
  }

  return data;
}

try {
  const [action, id] = process.argv.slice(2);

  if (!action || action === "list") {
    const pending = await request("/admin/pending");

    if (!pending.length) {
      console.log("No pending commands.");
    } else {
      for (const item of pending) {
        console.log("\nRequest ID:", item.id);
        console.log("Directory:", item.cwd);
        console.log("Command:", item.command);
        console.log("Approve: node --env-file=.env src/approve.js approve " + item.id);
        console.log("Reject:  node --env-file=.env src/approve.js reject " + item.id);
      }
    }
  } else if ((action === "approve" || action === "reject") && id) {
    const result = await request(
      `/admin/${action}/${encodeURIComponent(id)}`,
      "POST"
    );
    console.log(result);
  } else {
    console.log("Usage:");
    console.log("node --env-file=.env src/approve.js list");
    console.log("node --env-file=.env src/approve.js approve ID");
    console.log("node --env-file=.env src/approve.js reject ID");
  }
} catch (error) {
  console.error("Approval error:", error.message);
  process.exitCode = 1;
}
