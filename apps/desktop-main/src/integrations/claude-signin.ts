// "Sign in with Claude": use the Claude plan the person already pays for.
//
// This works through two tools the person installs themselves: Claude Code
// (which holds the sign-in) and Meridian (a small local gateway that speaks
// the Anthropic API on 127.0.0.1 and answers with that sign-in). The app only
// starts the gateway and talks to it on this computer; it never reads or
// stores the sign-in itself.

import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const CLAUDE_GATEWAY_URL = "http://127.0.0.1:3456";

export type ClaudeSigninStatus = {
  /** The Meridian gateway program is installed. */
  gatewayInstalled: boolean;
  /** Claude Code is installed. */
  claudeInstalled: boolean;
  /** A Claude Code sign-in appears to exist (always "unknown" on macOS, where it lives in the Keychain). */
  signedIn: boolean | "unknown";
  /** The gateway is answering right now. */
  running: boolean;
};

let child: ChildProcess | null = null;

const onPath = (command: string): boolean => {
  const finder = process.platform === "win32" ? "where" : "which";
  try {
    return spawnSync(finder, [command], { stdio: "ignore", timeout: 4000 }).status === 0;
  } catch {
    return false;
  }
};

const isLocal = (baseUrl: string) => {
  try {
    return ["127.0.0.1", "localhost", "[::1]"].includes(new URL(baseUrl).hostname);
  } catch {
    return false;
  }
};

export const isClaudeGatewayRunning = async (baseUrl = CLAUDE_GATEWAY_URL): Promise<boolean> => {
  try {
    // Any HTTP answer means something is listening there.
    await fetch(`${baseUrl.replace(/\/$/, "")}/health`, { signal: AbortSignal.timeout(1500) });
    return true;
  } catch {
    return false;
  }
};

export const getClaudeSigninStatus = async (baseUrl = CLAUDE_GATEWAY_URL): Promise<ClaudeSigninStatus> => {
  const credentials = path.join(os.homedir(), ".claude", ".credentials.json");
  return {
    gatewayInstalled: onPath("meridian"),
    claudeInstalled: onPath("claude"),
    signedIn: process.platform === "darwin" ? "unknown" : fs.existsSync(credentials),
    running: await isClaudeGatewayRunning(baseUrl),
  };
};

/**
 * Makes sure the gateway is answering, starting it if this app can.
 * Throws a plain-English Error when it cannot.
 */
export const ensureClaudeGateway = async (baseUrl = CLAUDE_GATEWAY_URL): Promise<void> => {
  if (await isClaudeGatewayRunning(baseUrl)) return;
  // Only ever start the gateway for an address on this computer.
  if (!isLocal(baseUrl)) throw new Error("The Claude gateway address is not on this computer and is not answering.");
  if (!onPath("meridian")) {
    throw new Error(
      "Claude sign-in needs the Meridian helper, which is not installed. Install it with: npm install -g @rynfar/meridian"
    );
  }
  // SR-20: meridianBaseUrl comes from the renderer. Start the gateway only on the
  // port this app will poll, and only on an ordinary user port.
  const url = new URL(baseUrl);
  const port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
  if (url.protocol !== "http:" || !Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error("The Claude gateway address must be http://127.0.0.1 with a port from 1024 to 65535.");
  }
  if (!child || child.exitCode !== null) {
    child = spawn("meridian", [], {
      env: { ...process.env, MERIDIAN_HOST: "127.0.0.1", MERIDIAN_PORT: String(port) },
      stdio: "ignore",
      shell: process.platform === "win32",
      windowsHide: true,
    });
    child.on("error", () => {
      child = null;
    });
    child.on("exit", () => {
      child = null;
    });
  }
  for (let attempt = 0; attempt < 40; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (await isClaudeGatewayRunning(baseUrl)) return;
    if (!child) break;
  }
  throw new Error("The Claude helper did not start. Open a terminal, run “meridian”, and read what it says.");
};

/** Stops the gateway only if this app started it. */
export const disposeClaudeGateway = () => {
  if (child && child.exitCode === null) child.kill();
  child = null;
};
