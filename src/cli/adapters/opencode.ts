import type { PlatformAdapter, NormalizedHookInput, HookResult } from '../types.js';

// Maps OpenCode event data to NormalizedHookInput.
//
// OpenCode plugins are in-process JS modules (not CLI-based), so this adapter
// is primarily used when the bridge plugin spawns `worker-service.cjs hook opencode <event>`.
//
// OpenCode field mapping:
//   Session ID: session.id, sessionId, or id
//   CWD: directory, worktree, or cwd
//   Tool: tool (name string), args (input object), result (response)
//   Prompt: content, message, or prompt
//   File: filePath, path
export const opencodeAdapter: PlatformAdapter = {
  normalizeInput(raw) {
    const r = (raw ?? {}) as any;

    const isFileEdit = !!r.filePath && !r.tool;

    return {
      sessionId: r.sessionId ?? r.session_id ?? r.id,
      cwd: r.directory ?? r.worktree ?? r.cwd ?? process.cwd(),
      prompt: r.content ?? r.message ?? r.prompt,
      toolName: isFileEdit ? 'write_file' : (r.tool ?? r.toolName ?? r.tool_name),
      toolInput: isFileEdit ? { filePath: r.filePath, edits: r.edits } : (r.args ?? r.toolInput ?? r.tool_input),
      toolResponse: isFileEdit ? { success: true } : (r.result ?? r.toolResponse ?? r.tool_response),
      transcriptPath: undefined,
      filePath: r.filePath ?? r.path ?? r.file_path,
      edits: r.edits,
    };
  },
  formatOutput(result) {
    return { continue: result.continue ?? true };
  }
};
