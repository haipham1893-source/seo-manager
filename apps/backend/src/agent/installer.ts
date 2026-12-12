import crypto from "node:crypto";
import fs from "node:fs";

/**
 * The file the boss downloads (W23, D16): a .cmd with the server address and this computer's token.
 * It downloads agent.ps1 from the app (served from the web UI folder) and runs its -Install mode.
 */
export function agentInstaller(server: string, token: string): string {
  if (!/^https?:\/\/[A-Za-z0-9.:-]+$/.test(server)) throw new Error("bad server address");
  if (!/^[A-Za-z0-9_-]+$/.test(token)) throw new Error("bad token");
  const lines = [
    "@echo off",
    "chcp 65001 >nul",
    "title SEO Manager - phan mem lay anh",
    'set "D=%LOCALAPPDATA%\\SeoManagerAgent"',
    'if not exist "%D%" mkdir "%D%"',
    "echo Dang tai phan mem lay anh tu SEO Manager...",
    `powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -UseBasicParsing -Uri '${server}/agent.ps1' -OutFile \\"$env:LOCALAPPDATA\\SeoManagerAgent\\agent.ps1\\""`,
    "if errorlevel 1 (",
    "  echo Khong tai duoc. Kiem tra mang roi chay lai file nay.",
    "  pause",
    "  exit /b 1",
    ")",
    `powershell -NoProfile -ExecutionPolicy Bypass -STA -File "%D%\\agent.ps1" -Install -Server "${server}" -Token "${token}"`,
    "exit /b 0",
    "",
  ];
  return lines.join("\r\n");
}

let cache: { file: string; mtime: number; sha: string } | null = null;

/** SHA-256 of the agent script the app serves; the agent updates itself when its own copy differs. */
export function scriptSha(file: string): string {
  if (!file || !fs.existsSync(file)) return "";
  const mtime = fs.statSync(file).mtimeMs;
  if (cache?.file === file && cache.mtime === mtime) return cache.sha;
  const sha = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  cache = { file, mtime, sha };
  return sha;
}
