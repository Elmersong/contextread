import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");
const runtimeDir = path.join(__dirname, "runtime");
const runtimeDistDir = path.join(runtimeDir, "dist");
const runtimeServerDir = path.join(runtimeDir, "server");

function run(cmd, cwd) {
  console.log(`\n> ${cmd} (in ${cwd})`);
  execSync(cmd, { cwd, stdio: "inherit" });
}

// 1. Build frontend + bundled backend from root project
run("npm run build", rootDir);
run("npm run build:server", rootDir);

// 2. Clean and recreate desktop/runtime
fs.rmSync(runtimeDir, { recursive: true, force: true });
fs.mkdirSync(runtimeDistDir, { recursive: true });
fs.mkdirSync(runtimeServerDir, { recursive: true });

// 3. Copy built frontend assets
fs.cpSync(path.join(rootDir, "dist"), runtimeDistDir, { recursive: true });

// 4. Copy bundled server.mjs
fs.copyFileSync(
  path.join(rootDir, "dist-server", "server.mjs"),
  path.join(runtimeServerDir, "server.mjs")
);

// 5. Build lean production-only node_modules for the embedded server
const rootPkg = JSON.parse(
  fs.readFileSync(path.join(rootDir, "package.json"), "utf8")
);
const serverDepNames = [
  "@google/genai",
  "compromise",
  "dotenv",
  "express",
  "msedge-tts",
  "multer",
  "pdfjs-dist",
];

const runtimeDependencies = {};
for (const dep of serverDepNames) {
  if (rootPkg.dependencies?.[dep]) {
    runtimeDependencies[dep] = rootPkg.dependencies[dep];
  }
}

fs.writeFileSync(
  path.join(runtimeServerDir, "package.json"),
  JSON.stringify(
    {
      name: "contextread-runtime-server",
      private: true,
      type: "module",
      dependencies: runtimeDependencies,
    },
    null,
    2
  )
);

run("npm install --omit=dev --no-audit --no-fund", runtimeServerDir);
console.log("\n[OK] Desktop runtime bundle prepared at desktop/runtime");
