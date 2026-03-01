/**
 * Claude-Mem Bridge Plugin for OpenCode
 *
 * Bridges OpenCode's in-process plugin events to claude-mem's Worker API (port 37777).
 * Install by copying to ~/.config/opencode/plugins/ or .opencode/plugins/
 *
 * Event mapping:
 *   session.created           → ensure worker running, track session
 *   message.updated (user)    → POST /api/sessions/init
 *   tool.execute.after        → POST /api/sessions/observations
 *   file.edited               → POST /api/sessions/observations (as write_file)
 *   session.idle              → POST /api/sessions/summarize + /api/sessions/complete
 *   session.compacting        → GET  /api/context/inject (inject memory into compaction)
 */

import { readFileSync } from "fs";
import { join } from "path";
import { homedir } from "os";

const DEFAULT_PORT = 37777;
const HEALTH_TIMEOUT_MS = 3000;

function getWorkerPort(): number {
  try {
    const settingsPath = join(homedir(), ".claude-mem", "settings.json");
    const settings = JSON.parse(readFileSync(settingsPath, "utf-8"));
    const port = parseInt(settings.CLAUDE_MEM_WORKER_PORT, 10);
    return Number.isFinite(port) ? port : DEFAULT_PORT;
  } catch {
    return DEFAULT_PORT;
  }
}

async function isWorkerHealthy(port: number): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: controller.signal,
    });
    clearTimeout(timeout);
    return res.ok;
  } catch {
    return false;
  }
}

async function workerPost(
  port: number,
  path: string,
  body: Record<string, unknown>
): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function workerGet(port: number, path: string): Promise<string | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}${path}`);
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

function getProjectName(cwd: string): string {
  if (!cwd) return "unknown-project";
  const parts = cwd.replace(/\\/g, "/").split("/");
  return parts[parts.length - 1] || "unknown-project";
}

// State tracked across the session lifecycle
interface SessionState {
  sessionId: string | null;
  initialized: boolean;
  cwd: string;
}

export const ClaudeMemPlugin = async (ctx: {
  project: any;
  client: any;
  $: any;
  directory: string;
  worktree: string;
}) => {
  const port = getWorkerPort();
  const healthy = await isWorkerHealthy(port);

  if (!healthy) {
    // Try starting the worker via bun if available
    try {
      const workerPath = join(
        homedir(),
        ".claude",
        "plugins",
        "marketplaces",
        "thedotmack",
        "scripts",
        "worker-service.cjs"
      );
      ctx.$`bun ${workerPath} start`.quiet();
      // Give it a moment to start
      await new Promise((resolve) => setTimeout(resolve, 2000));
    } catch {
      // Worker start failed - plugin will degrade gracefully
    }
  }

  const state: SessionState = {
    sessionId: null,
    initialized: false,
    cwd: ctx.directory || ctx.worktree || process.cwd(),
  };

  return {
    // Track session lifecycle via generic event handler
    event: async ({ event }: { event: { type: string; properties?: any } }) => {
      switch (event.type) {
        case "session.created": {
          const props = event.properties ?? {};
          state.sessionId = props.id ?? props.sessionId ?? null;
          state.initialized = false;
          break;
        }

        case "session.idle": {
          if (!state.sessionId) break;
          // Summarize (no transcript for OpenCode, send without last_assistant_message)
          await workerPost(port, "/api/sessions/summarize", {
            contentSessionId: state.sessionId,
          });
          // Mark session complete
          await workerPost(port, "/api/sessions/complete", {
            contentSessionId: state.sessionId,
          });
          state.initialized = false;
          break;
        }

        case "session.deleted": {
          state.sessionId = null;
          state.initialized = false;
          break;
        }
      }
    },

    // Capture user messages → session init
    "message.updated": async (input: any) => {
      const msg = input?.message ?? input;
      const role = msg?.role ?? msg?.type;

      // Only init on user messages
      if (role !== "user") return;

      const sessionId =
        msg?.sessionId ?? msg?.session_id ?? state.sessionId;
      if (!sessionId) return;

      state.sessionId = sessionId;

      // Only init once per session (first user message)
      if (state.initialized) return;
      state.initialized = true;

      const prompt =
        msg?.content ?? msg?.text ?? msg?.message ?? "[media prompt]";
      const project = getProjectName(state.cwd);

      await workerPost(port, "/api/sessions/init", {
        contentSessionId: sessionId,
        project,
        prompt: typeof prompt === "string" ? prompt : JSON.stringify(prompt),
      });
    },

    // Capture tool executions → observations
    "tool.execute.after": async (input: any, output: any) => {
      if (!state.sessionId) return;

      const toolName = input?.tool ?? input?.name ?? "unknown";
      const toolInput = output?.args ?? input?.args ?? input?.input;
      const toolResponse = output?.result ?? output?.output ?? output;

      await workerPost(port, "/api/sessions/observations", {
        contentSessionId: state.sessionId,
        tool_name: toolName,
        tool_input: toolInput,
        tool_response: toolResponse,
        cwd: state.cwd,
      });
    },

    // Capture file edits → observations (as write_file tool)
    "file.edited": async (input: any) => {
      if (!state.sessionId) return;

      const filePath =
        input?.filePath ?? input?.path ?? input?.file ?? "unknown";
      const edits = input?.edits ?? input?.changes ?? input?.content;

      await workerPost(port, "/api/sessions/observations", {
        contentSessionId: state.sessionId,
        tool_name: "write_file",
        tool_input: { filePath, edits },
        tool_response: { success: true },
        cwd: state.cwd,
      });
    },

    // Inject memory context during session compaction
    "experimental.session.compacting": async (input: any, output: any) => {
      const project = getProjectName(state.cwd);
      const context = await workerGet(
        port,
        `/api/context/inject?projects=${encodeURIComponent(project)}`
      );

      if (context && output?.context) {
        output.context.push(context);
      }
    },
  };
};

export default ClaudeMemPlugin;
