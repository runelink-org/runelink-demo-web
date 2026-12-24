// Compares builds of the app in a browser. See perf/README.md.
import { readFileSync, readdirSync, statSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { gzipSync } from "node:zlib";

const RUNS = 3;
const PASSWORD = "correct horse battery staple";
// A server that runelink-perf seeds
const SERVER_ID = "00000000-0000-4000-8000-000000000001";

const [host, ...builds] = process.argv.slice(2);
if (host === undefined || builds.length === 0) {
  console.error("Usage: node perf/run.mjs <host> <build directory>...");
  process.exit(1);
}
const api = `http://${host}`;

const discovery = await fetch(`${api}/.well-known/runelink`);
const { http: capabilities } = await discovery.json();
const capabilityHeader = (capability) => ({
  "Runelink-Capability": `${capability}@${capabilities[capability].at(-1)}`,
});

async function logIn(username) {
  const response = await fetch(`${api}/auth/token`, {
    method: "POST",
    headers: capabilityHeader("auth.token"),
    body: new URLSearchParams({
      grant_type: "password",
      username,
      password: PASSWORD,
      client_id: "perf",
    }),
  });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

const author = { name: "user1", host };
const authorization = {
  Authorization: `Bearer ${(await logIn(author.name)).access_token}`,
};
const serverPath = `/servers/${encodeURIComponent(host)}/${SERVER_ID}`;
const server = await fetch(`${api}${serverPath}/with_channels`, {
  headers: { ...authorization, ...capabilityHeader("servers.read") },
});
const { channels } = await server.json();
const channelPaths = channels
  .slice(0, 2)
  .map((channel) => `${serverPath}/channels/${channel.id}`);
const threadsPath = `/channels/${encodeURIComponent(host)}/${channels[0].id}/threads`;
const threadsReply = await fetch(`${api}${threadsPath}`, {
  headers: { ...authorization, ...capabilityHeader("threads.read") },
});
const [thread] = (await threadsReply.json()).threads;
const messagesUrl = ({ text_channel_id }) =>
  `${api}/text_channels/${encodeURIComponent(host)}/${text_channel_id}/messages`;

const account = { name: "alice", host };
const { expires_in, ...tokens } = await logIn(account.name);
const auth = {
  refresh_token: tokens.refresh_token,
  access_token: tokens.access_token,
  expires_at: Math.floor(Date.now() / 1000) + expires_in,
  client_id: "perf",
};

function page(build) {
  const config = {
    storage: {
      "runelink.demo.app-config": JSON.stringify({
        active_account: account,
        accounts: [account],
      }),
      "runelink.demo.auth-cache": JSON.stringify({
        accounts: { [`${account.name}@${host}`]: auth },
      }),
      "runelink.demo.host-transports": JSON.stringify({
        [host]: { secure: false, allow_insecure: true },
      }),
    },
    channelPaths,
    threadPath: `${channelPaths[0]}/threads/${thread.id}`,
    post: {
      channelUrl: messagesUrl(channels[0]),
      threadUrl: messagesUrl(thread),
      headers: {
        ...authorization,
        ...capabilityHeader("messages.create"),
        "Content-Type": "application/json",
      },
      body: { author },
    },
  };
  const probe = readFileSync(new URL("probe.js", import.meta.url), "utf8");
  return readFileSync(path.join(build, "index.html"), "utf8").replace(
    "<head>",
    () =>
      `<head><script>window.perfConfig = ${JSON.stringify(config)};\n${probe}</script>`
  );
}

const TYPES = {
  ".css": "text/css",
  ".js": "text/javascript",
  ".svg": "image/svg+xml",
};
const results = builds.map(() => []);
const urls = [];

function serve(build, index) {
  const server = http.createServer(async (request, response) => {
    const { pathname } = new URL(request.url, "http://localhost");
    if (pathname === "/perf-result") {
      const body = await new Response(request).json();
      if (body.error) {
        console.error(body.error);
        process.exit(1);
      }
      results[index].push(body.results);
      const isLast =
        index === builds.length - 1 && results[index].length === RUNS;
      const next = isLast ? null : urls[(index + 1) % builds.length];
      response.end(JSON.stringify({ next }), () => {
        if (!isLast) return;
        report();
        process.exit();
      });
      return;
    }
    const file = path.join(build, path.normalize(pathname));
    if (statSync(file, { throwIfNoEntry: false })?.isFile()) {
      response.setHeader("Content-Type", TYPES[path.extname(file)] ?? "");
      response.end(readFileSync(file));
      return;
    }
    response.setHeader("Content-Type", "text/html");
    response.end(page(build));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve(`http://127.0.0.1:${port}${channelPaths[0]}`);
    });
  });
}

function bundleSize(build, extension) {
  const files = readdirSync(build, { recursive: true }).filter((file) =>
    file.endsWith(extension)
  );
  const gzipped = files.map(
    (file) => gzipSync(readFileSync(path.join(build, file))).length
  );
  return gzipped.reduce((total, size) => total + size, 0) / 1000;
}

function report() {
  const row = (cells) => console.log(`| ${cells.join(" | ")} |`);
  const compare = (value) =>
    builds.map((_, index) => value(index).toFixed(0)).join(" → ");
  console.log(
    `JS ${builds.map((build) => bundleSize(build, ".js").toFixed(1)).join(" → ")} kB, CSS ${builds.map((build) => bundleSize(build, ".css").toFixed(1)).join(" → ")} kB, gzipped\n`
  );
  row(["Step", "ms", "Blocked ms", "Commits", "Renders", "Requests"]);
  row(Array(6).fill("---"));
  const median = (values) => values.sort((a, b) => a - b)[values.length >> 1];
  for (const step of Object.keys(results[0][0])) {
    const keys = ["time", "blocked", "commits", "renders", "requests"];
    const cells = keys.map((key) =>
      compare((index) =>
        median(results[index].map((result) => result[step]?.[key] ?? NaN))
      )
    );
    row([step, ...cells]);
  }
  for (const [index, build] of builds.entries()) {
    console.log(`\nMost rendered in ${build}:\n`);
    for (const [step, { components }] of Object.entries(results[index][0])) {
      const names = components.map(([name, count]) => `${name} ${count}`);
      console.log(`- ${step}: ${names.join(", ")}`);
    }
  }
}

for (const [index, build] of builds.entries()) {
  urls.push(await serve(build, index));
}
console.log(`Open ${urls[0]}`);
