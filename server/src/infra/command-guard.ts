/** Ports Spyro itself occupies; the agent may never kill processes on these. */
const SPYRO_OWN_PORTS = [8791, 5173, 4100];

/** Commands that can indiscriminately terminate Spyro or its managed runtime. */
export function processTerminationRisk(command: string): string | undefined {
  const checks: [RegExp, string][] = [
    [/(?:^|[;&|]\s*)(?:!\s*)?(?:sudo\s+|command\s+|builtin\s+|exec\s+|env\s+)*(?:pkill|killall|taskkill|stop-process)\b/i,
      "process-wide kill commands can terminate Spyro; use Spyro's managed Stop or kill_shell control instead"],
    // Allow plain `kill <pid>` / `kill -9 <pid>` for a specific numeric PID (cleanup),
    // but block dangerous forms: command substitution, vars, process groups, or mixed shell tricks.
    [/(?:^|[;&|]\s*)(?:!\s*)?(?:sudo\s+|command\s+|builtin\s+|exec\s+|env\s+)*kill\b(?!\s+(?:-[A-Za-z0-9]+\s+)*\d+(?:\s+\d+)*\s*$)[^\n]*/i,
      "direct process signals can terminate Spyro; use kill_shell for managed shells, or a plain `kill <pid>` for a specific process"],
    [/\b(?:process\.kill|os\.kill|os\.killpg)\s*\(/i,
      "scripts that signal Spyro processes are blocked; use Spyro's managed Stop control instead"],
    [/\bxargs\b[^;&|]*\b(?:kill|pkill|killall)\b/i,
      "piped process-kill commands can terminate Spyro; use Spyro's managed Stop control instead"],
    [/\bfuser\b[^;&|]*\s-k(?:ill)?\b/i,
      "fuser kill commands can terminate Spyro's API listener; use Spyro's managed Stop control instead"],
    // Block any command that targets Spyro's own ports (e.g. `kill $(lsof -ti:8791)`).
    // Spyro may never kill its own localhost, whatever port it is on.
    [new RegExp(
      `(?:^|[;&|\\s])(?:!\\s*)?(?:sudo\\s+|command\\s+|builtin\\s+|exec\\s+|env\\s+)*` +
      `(?:lsof|fuser|ss|netstat)[^;&|]*` +
      `(:${SPYRO_OWN_PORTS.join("|")})[^;&|]*(?:kill|pkill|killall|xargs|fuser)`,
      "i",
    ),
      "Spyro can never kill its own localhost port 8791; project localhost ports may be killed instead"],
    [new RegExp(
      `(?:^|[;&|\\s])(?:!\\s*)?(?:sudo\\s+|command\\s+|builtin\\s+|exec\\s+|env\\s+)*` +
      `kill[^;&|]*(:${SPYRO_OWN_PORTS.join("|")})`,
      "i",
    ),
      "Spyro can never kill its own localhost port 8791; project localhost ports may be killed instead"],
  ];
  return checks.find(([pattern]) => pattern.test(command))?.[1];
}
