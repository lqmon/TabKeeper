// Privacy checks, run by `pnpm lint` and CI. Proves the README's claims statically:
//   1. No HTTP client crate in the desktop app's dependency tree on any desktop target.
//   2. Rust code opens no outbound sockets, and the server binds loopback only.
//   3. Rust logs at info/warn/error never take URL, title or domain fields.
//   4. The UI and shared code use no network API at all (only Tauri IPC).
//   5. The extensions talk only to 127.0.0.1 (plus the favicon exception documented in D12).
//   6. The app's CSP only allows IPC connections, and no updater is configured.
// The runtime side (no URLs in server logs) is asserted in extension/e2e/pair-and-snapshot.spec.ts.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = join(root, "apps/desktop/src-tauri/Cargo.toml");
const failures = [];
const fail = (msg) => failures.push(msg);

function walk(dir, exts, skip = []) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (skip.some((s) => p.replaceAll("\\", "/").includes(s))) continue;
    if (statSync(p).isDirectory()) out.push(...walk(p, exts, skip));
    else if (exts.some((e) => p.endsWith(e))) out.push(p);
  }
  return out;
}
const rel = (p) => relative(root, p);

// 1. Dependency tree per desktop target.
const FORBIDDEN_CRATES = ["reqwest", "ureq", "curl", "isahc", "surf", "attohttpc", "minreq", "hyper-tls", "hyper-rustls", "native-tls", "openssl", "rustls", "tauri-plugin-updater", "tauri-plugin-http", "sentry"];
for (const target of ["aarch64-apple-darwin", "x86_64-apple-darwin", "x86_64-pc-windows-msvc", "x86_64-unknown-linux-gnu"]) {
  const tree = execFileSync("cargo", ["tree", "--manifest-path", manifest, "-e", "normal", "--target", target, "--prefix", "none"], { encoding: "utf8" });
  const crates = new Set(tree.split("\n").map((l) => l.split(" ")[0]).filter(Boolean));
  for (const c of FORBIDDEN_CRATES) if (crates.has(c)) fail(`dependency ${c} is in the ${target} build (network client)`);
}

// 2 and 3. Rust sources, excluding test modules and test files.
for (const file of walk(join(root, "apps/desktop/src-tauri/src"), [".rs"], ["src/server/tests.rs"])) {
  const full = readFileSync(file, "utf8");
  const code = full.split("#[cfg(test)]")[0];
  for (const [re, why] of [
    [/TcpStream::connect|UdpSocket|std::net::TcpStream/, "opens an outbound socket"],
    [/Ipv4Addr::UNSPECIFIED|0\.0\.0\.0|Ipv6Addr::UNSPECIFIED|\[::\]/, "binds a non-loopback address"],
    [/reqwest|ureq::|hyper::client|hyper_util::client/, "uses an HTTP client"],
  ]) {
    if (re.test(code)) fail(`${rel(file)} ${why}`);
  }
  for (const m of code.matchAll(/tracing::(info|warn|error)!\(([\s\S]*?)\);/g)) {
    if (/\b(url|title|domain|normalized_url)\s*[=,)%]/.test(m[2])) fail(`${rel(file)} logs a URL, title or domain at ${m[1]} level: ${m[0].slice(0, 80)}`);
  }
}

// 4. UI and shared code: no network APIs.
const NETWORK_API = /\bfetch\s*\(|XMLHttpRequest|new\s+WebSocket|\.WebSocket\b|sendBeacon|new\s+EventSource|navigator\.connection/;
for (const file of [
  ...walk(join(root, "apps/desktop/src"), [".ts", ".tsx"], [".test."]),
  ...walk(join(root, "packages/shared/src"), [".ts"]),
]) {
  if (NETWORK_API.test(readFileSync(file, "utf8"))) fail(`${rel(file)} uses a network API; the app talks to its core over IPC only`);
}
const html = readFileSync(join(root, "apps/desktop/index.html"), "utf8");
if (/(src|href)=["']https?:/.test(html)) fail("apps/desktop/index.html loads something from the network");

// 5. Extensions and their shared client: network calls only in the known files, and only
// loopback URLs anywhere.
const ALLOWED_NETWORK_FILES = {
  extension: ["src/background/favicon.ts", "src/background/main.ts"],
  "packages/client": ["src/transport.ts"],
  "editor-extension": ["src/extension.ts"],
};
for (const [pkg, allowed] of Object.entries(ALLOWED_NETWORK_FILES)) {
  for (const file of walk(join(root, pkg, "src"), [".ts"])) {
    const text = readFileSync(file, "utf8");
    const r = relative(join(root, pkg), file).replaceAll("\\", "/");
    if (NETWORK_API.test(text) && !allowed.includes(r)) fail(`${pkg}/${r} uses a network API outside the allowed files`);
    for (const m of text.matchAll(/\b(?:https?|wss?):\/\/([^/"'`\s:]+)/g)) {
      if (!["127.0.0.1", "tabkeeper.invalid"].includes(m[1])) fail(`${pkg}/${r} contains a non-loopback URL: ${m[0]}`);
    }
  }
}
const wxt = readFileSync(join(root, "extension/wxt.config.ts"), "utf8");
for (const m of wxt.matchAll(/host_permissions:\s*\[([^\]]*)\]/g)) {
  if (m[1].replace(/"http:\/\/127\.0\.0\.1\/\*"/g, "").trim()) fail(`extension host_permissions grant more than 127.0.0.1: ${m[1]}`);
}

// 6. App config.
const conf = JSON.parse(readFileSync(join(root, "apps/desktop/src-tauri/tauri.conf.json"), "utf8"));
const csp = conf.app?.security?.csp ?? "";
const connect = (csp.match(/connect-src([^;]*)/)?.[1] ?? "").trim().split(/\s+/);
if (!connect.length || connect.some((s) => !["ipc:", "http://ipc.localhost"].includes(s))) fail(`CSP connect-src allows more than IPC: ${connect.join(" ")}`);
if (conf.plugins?.updater) fail("an updater is configured; updates are manual downloads");

if (failures.length) {
  console.error(`Privacy check failed:\n  - ${failures.join("\n  - ")}`);
  process.exit(1);
}
console.log("Privacy check passed: no network clients, loopback-only server and extension, IPC-only UI, no URLs in logs.");
