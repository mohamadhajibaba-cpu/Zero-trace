import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const files = ["src", "tests", "migrations", "scripts", "deploy", "docs", "README.md", "RELEASE_REPORT.md", ".env.example", ".gitignore", "package.json", "package-lock.json", "next.config.ts", "tsconfig.json", "eslint.config.mjs", "postcss.config.mjs", "drizzle.config.ts"];
mkdirSync("public/downloads", { recursive: true });
execFileSync("zip", ["-qr", "public/downloads/rich-wallet-scanner.zip", ...files.filter(existsSync), "-x", "*.tsbuildinfo", "*.log", "*.png", "*/.env", ".env"], { stdio: "inherit" });
writeFileSync("public/downloads/README.txt", "Rich Wallet Scanner release. Extract, copy .env.example to .env, set secrets, run migrations, then npm ci && npm run build && npm run start.\n");
console.log("Created public/downloads/rich-wallet-scanner.zip");
