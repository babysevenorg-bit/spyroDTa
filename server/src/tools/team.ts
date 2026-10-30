import type { Tool } from "./types.js";

/** Post a finding to the team board so other members can use it. */
export const boardPostTool: Tool = {
  name: "board_post",
  description:
    "Post a finding, question, or blocker to the shared team board. Other agents running in the same " +
    "team can read it. Use short topics so others can filter by topic.",
  parameters: {
    type: "object",
    properties: {
      topic: { type: "string", description: "Short label, e.g. 'api', 'schema', 'blocker'." },
      body: { type: "string", description: "The finding or question." },
    },
    required: ["body"],
  },
  async execute(args, ctx) {
    if (!ctx.board) return "Error: you are not running as part of a team.";
    const author = ctx.memberName || "agent";
    const body = String(args.body || "").trim().slice(0, 1800);
    if (!body) return "Error: body is required.";
    ctx.board.post(author, String(args.topic || "note"), body);
    return `Posted to the board under [${args.topic || "note"}].`;
  },
};

/** Read what the rest of the team has posted. */
export const boardReadTool: Tool = {
  name: "board_read",
  description:
    "Read the shared team board to see what the other agents have found. Optionally filter by topic.",
  parameters: {
    type: "object",
    properties: {
      topic: { type: "string", description: "Only show entries with this topic." },
    },
  },
  async execute(args, ctx) {
    if (!ctx.board) return "Error: you are not running as part of a team.";
    const me = ctx.memberName || "agent";
    if (args.topic) {
      const items = ctx.board.read({ topic: String(args.topic) }) as any[];
      const mine = items.filter((e) => e.author !== me);
      return mine.length ? mine.map((e) => `[${e.topic}] ${e.author}: ${e.body}`).join("\n") : "(nothing on this topic yet)";
    }
    return ctx.board.render(me);
  },
};

export const teamTool: Tool = {
  name: "team",
  description:
    "Run a collaborative team for a complex goal. Each specialist first plans independently with read-only " +
    "tools, then reviews teammates' approaches in a shared discussion, after which Spyro posts one agreed " +
    "plan and assigns non-overlapping work. Specialists implement in parallel in the shared project, and " +
    "Spyro verifies the integrated result using the user's normal approval and permission rules. Live " +
    "messages, board posts, and tool activity are streamed to the chat. Use only when the user explicitly asks " +
    "for beta collaboration; teams can add model usage and use configured subagent profiles.",
  parameters: {
    type: "object",
    properties: {
      task: { type: "string", description: "The shared goal every member works toward." },
      roles: {
        type: "array",
        description: "At least two distinct configured subagent profiles with task-specific focus areas. The main agent coordinates and verifies.",
        items: {
          type: "object",
          properties: {
            name: { type: "string", description: "Name of a configured subagent profile from the available agent catalog." },
            focus: { type: "string", description: "The task-specific specialty this member should investigate or build." },
          },
          required: ["name", "focus"],
        },
      },
      concurrency: {
        type: "number",
        description: "Max specialists to run at once (default: 1, to avoid provider in-flight budget errors).",
      },
      max_steps: { type: "number", description: "Maximum model/tool steps allowed per specialist build phase (default 8)." },
    },
    required: ["task", "roles"],
  },
  async execute(args, ctx) {
    if (!ctx.runTeam) return "Error: teams are not available in this context.";
    const task = String(args.task || args.goal || ctx.userRequest || "").trim();
    if (!task) {
      return "I couldn't start the team because the required goal was missing. Retry the team tool with { task: <the user's goal>, roles: [{ name, focus }, ...] }. Do not claim the team started.";
    }
    const suppliedRoles = Array.isArray(args.roles)
      ? args.roles.map((r: any) => ({ name: String(r.name || ""), focus: String(r.focus || "") }))
      : [];
    const available = ctx.agents?.list() || [];
    if (!available.length) return "No configured subagent profiles are available for beta collaboration. Add profiles under .claude/agents first.";
    const roles = suppliedRoles.filter((r) => r.name && r.focus).slice(0, 3);
    if (roles.length < 2) return "Beta teams require at least two configured agent roles. Choose names from the available agent catalog and give each a distinct focus.";
    const normalizedRoles = roles.map((role) => {
      const profile = available.find((agent) => agent.name.toLowerCase() === role.name.toLowerCase());
      return profile ? { name: profile.name, focus: role.focus } : null;
    });
    if (normalizedRoles.some((role) => !role)) {
      return `Unknown team member. Available profiles: ${available.map((agent) => agent.name).join(", ")}.`;
    }
    const unique = new Set(normalizedRoles.map((role) => role!.name.toLowerCase()));
    if (unique.size !== normalizedRoles.length) return "Choose a different configured agent for each team role.";
    return await ctx.runTeam({
      task,
      roles: normalizedRoles as { name: string; focus: string }[],
      maxSteps: Number(args.max_steps) || 8,
      concurrency: Number(args.concurrency) || 1,
    });
  },
};
