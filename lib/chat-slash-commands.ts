export interface SlashCommandSuggestion {
  name: string;
  summary: string;
}

const SLASH_COMMAND_NAMES = [
  "help",
  "status",
  "sandbox",
  "compact",
  "model",
  "permissions",
  "clear",
  "cost",
  "resume",
  "config",
  "mcp",
  "memory",
  "init",
  "diff",
  "version",
  "bughunter",
  "commit",
  "pr",
  "issue",
  "ultraplan",
  "teleport",
  "debug-tool-call",
  "export",
  "session",
  "plugin",
  "agents",
  "skills",
  "doctor",
  "plan",
  "review",
  "tasks",
  "theme",
  "vim",
  "voice",
  "upgrade",
  "usage",
  "stats",
  "rename",
  "copy",
  "share",
  "feedback",
  "hooks",
  "files",
  "context",
  "color",
  "effort",
  "fast",
  "exit",
  "branch",
  "rewind",
  "summary",
  "desktop",
  "ide",
  "tag",
  "brief",
  "advisor",
  "stickers",
  "insights",
  "thinkback",
  "release-notes",
  "security-review",
  "keybindings",
  "privacy-settings",
  "output-style",
  "add-dir",
  "allowed-tools",
  "api-key",
  "approve",
  "deny",
  "undo",
  "stop",
  "retry",
  "paste",
  "screenshot",
  "image",
  "terminal-setup",
  "search",
  "listen",
  "speak",
  "language",
  "profile",
  "max-tokens",
  "temperature",
  "system-prompt",
  "tool-details",
  "format",
  "pin",
  "unpin",
  "bookmarks",
  "workspace",
  "history",
  "tokens",
  "cache",
  "providers",
  "notifications",
  "changelog",
  "test",
  "lint",
  "build",
  "run",
  "git",
  "stash",
  "blame",
  "log",
  "cron",
  "team",
  "benchmark",
  "migrate",
  "reset",
  "telemetry",
  "env",
  "project",
  "templates",
  "explain",
  "refactor",
  "docs",
  "fix",
  "perf",
  "chat",
  "focus",
  "unfocus",
  "web",
  "map",
  "symbols",
  "references",
  "definition",
  "hover",
  "diagnostics",
  "autofix",
  "multi",
  "macro",
  "alias",
  "parallel",
  "agent",
  "subagent",
  "reasoning",
  "budget",
  "rate-limit",
  "metrics",
] as const;

const FEATURED_COMMANDS = [
  "help",
  "status",
  "clear",
  "model",
  "session",
  "agents",
  "tasks",
  "context",
  "history",
  "test",
  "lint",
  "build",
] as const;

const COMMAND_SUMMARIES: Record<string, string> = {
  help: "Show available slash commands",
  status: "Show current chat, connection, and session state",
  clear: "Start a fresh chat session",
  model: "Show or switch the active model",
  session: "List, switch, or create chat sessions",
  agents: "List avatar-linked agents available in chat",
  tasks: "Summarize tasks for the current session",
  context: "Show current session context and token usage",
  history: "Show current session history summary",
  test: "Run tests for the current project",
  lint: "Run linting for the current project",
  build: "Build the current project",
  run: "Run a command in the project context",
  git: "Run a git command in the workspace",
  docs: "Generate or show documentation",
  review: "Run a code review on current changes",
  explain: "Explain a file or code snippet",
  refactor: "Suggest refactoring for a file or function",
  perf: "Analyze performance of a function or file",
  diagnostics: "Show diagnostics for a file",
  symbols: "List symbols in a file",
  references: "Find all references to a symbol",
  definition: "Go to the definition of a symbol",
  hover: "Show hover information for a symbol",
};

function summaryForCommand(name: string) {
  return COMMAND_SUMMARIES[name] ?? "OpenClaw slash command";
}

function levenshteinDistance(left: string, right: string) {
  if (left === right) return 0;
  if (!left.length) return right.length;
  if (!right.length) return left.length;

  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  const current = new Array<number>(right.length + 1).fill(0);

  for (let leftIndex = 0; leftIndex < left.length; leftIndex += 1) {
    current[0] = leftIndex + 1;
    for (let rightIndex = 0; rightIndex < right.length; rightIndex += 1) {
      const substitutionCost = left[leftIndex] === right[rightIndex] ? 0 : 1;
      current[rightIndex + 1] = Math.min(
        current[rightIndex] + 1,
        previous[rightIndex + 1] + 1,
        previous[rightIndex] + substitutionCost,
      );
    }
    previous.splice(0, previous.length, ...current);
  }

  return previous[right.length];
}

export function isKnownSlashCommand(name: string) {
  return SLASH_COMMAND_NAMES.includes(name as (typeof SLASH_COMMAND_NAMES)[number]);
}

export function getSlashCommandSummary(name: string) {
  return summaryForCommand(name);
}

export function renderSlashCommandHelp(limit = 24) {
  return FEATURED_COMMANDS.slice(0, limit)
    .map((name) => `/${name} — ${summaryForCommand(name)}`)
    .join("\n");
}

export function suggestSlashCommands(input: string, limit = 8): SlashCommandSuggestion[] {
  const query = input.trim().replace(/^\//, "").toLowerCase();

  if (limit <= 0) return [];

  if (!query) {
    return FEATURED_COMMANDS.slice(0, limit).map((name) => ({
      name,
      summary: summaryForCommand(name),
    }));
  }

  return [...SLASH_COMMAND_NAMES]
    .map((name) => {
      const candidate = name.toLowerCase();
      const prefixRank =
        candidate.startsWith(query) || query.startsWith(candidate)
          ? 0
          : candidate.includes(query) || query.includes(candidate)
            ? 1
            : 2;
      return {
        name,
        summary: summaryForCommand(name),
        prefixRank,
        distance: levenshteinDistance(candidate, query),
      };
    })
    .filter((item) => item.prefixRank <= 1 || item.distance <= 2)
    .sort((left, right) => {
      if (left.prefixRank !== right.prefixRank) return left.prefixRank - right.prefixRank;
      if (left.distance !== right.distance) return left.distance - right.distance;
      return left.name.localeCompare(right.name);
    })
    .slice(0, limit)
    .map(({ name, summary }) => ({ name, summary }));
}
