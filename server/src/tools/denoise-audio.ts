import type { Tool } from "./types.js";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, dirname, resolve, basename } from "node:path";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";

function loadNvidiaKey(): string {
  if (process.env.NVIDIA_API_KEY) return process.env.NVIDIA_API_KEY;
  try {
    const cfg = JSON.parse(readFileSync(join(homedir(), ".claude-free", "config.json"), "utf-8"));
    return cfg?.apiKeys?.nvidia || cfg?.model?.apiKey || "";
  } catch { return ""; }
}

function hasGrpc(py: string): boolean {
  const r = spawnSync(py, ["-c", "import grpc, soundfile, numpy, tqdm"], { encoding: "utf-8", timeout: 15000 });
  return r.status === 0;
}

function ensureManagedVenv(): string | null {
  const venvDir = join(homedir(), ".claude-free", "venvs", "bnr");
  const py = join(venvDir, process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  if (existsSync(py) && hasGrpc(py)) return py;
  const base = ["python3", "python"].find((cmd) => spawnSync(cmd, ["--version"], { encoding: "utf-8" }).status === 0);
  if (!base) return null;
  mkdirSync(join(homedir(), ".claude-free", "venvs"), { recursive: true });
  const mk = spawnSync(base, ["-m", "venv", venvDir], { encoding: "utf-8", timeout: 120000 });
  if (mk.status !== 0) return null;
  const pip = spawnSync(py, ["-m", "pip", "install", "grpcio==1.67.1", "grpcio-tools==1.67.1", "soundfile==0.12.1", "numpy==1.26.4", "tqdm==4.67.1"], { encoding: "utf-8", timeout: 10 * 60 * 1000 });
  if (pip.status !== 0) return null;
  return hasGrpc(py) ? py : null;
}

function findPython(): string | null {
  const candidates = [process.env.BNR_PYTHON, "python3", "python"].filter(Boolean) as string[];
  for (const cmd of candidates) {
    const r = spawnSync(cmd, ["--version"], { encoding: "utf-8" });
    if (r.status === 0 && hasGrpc(cmd)) return cmd;
  }
  // auto-setup managed venv for easy user experience
  const managed = ensureManagedVenv();
  if (managed) return managed;
  for (const cmd of candidates) {
    const r = spawnSync(cmd, ["--version"], { encoding: "utf-8" });
    if (r.status === 0) return cmd;
  }
  return null;
}

export const denoiseAudioTool: Tool = {
  name: "denoise_audio",
  description:
    "Remove background noise from a speech audio file using NVIDIA Background Noise Removal (BNR). " +
    "Use this to clean voice notes, recordings, or call audio before transcription or sharing. " +
    "Input should be a WAV file (16-bit mono recommended, 16kHz or 48kHz). Returns the cleaned WAV path.",
  parameters: {
    type: "object",
    properties: {
      input_path: { type: "string", description: "Path to the input WAV audio file." },
      output_path: { type: "string", description: "Optional output WAV path. Defaults next to input with _denoised suffix." },
      intensity: { type: "number", description: "Denoising intensity 0-1 (default 1.0 = max)." },
      sample_rate: { type: "number", description: "Input sample rate: 48000 or 16000 (default 48000)." },
    },
    required: ["input_path"],
  },
  requiresApproval: false,

  async execute(args, ctx) {
    const cwd = ctx?.cwd || process.cwd();
    const inputRaw = String(args.input_path || "").trim();
    if (!inputRaw) return "Error: input_path is required.";
    const input = resolve(cwd, inputRaw);
    if (!existsSync(input)) return `Error: input file not found: ${input}`;

    const outRaw = String(args.output_path || "").trim();
    const out = outRaw
      ? resolve(cwd, outRaw)
      : join(dirname(input), basename(input).replace(/\.wav$/i, "") + "_denoised.wav");
    mkdirSync(dirname(out), { recursive: true });

    const key = loadNvidiaKey();
    if (!key) return "Error: NVIDIA API key not configured. Add it in Spyro settings first.";

    const py = findPython();
    if (!py) return "Error: python3 is required for denoise_audio.";

    if (!hasGrpc(py)) {
      return [
        "Error: Python deps missing for denoise_audio (grpcio, soundfile, numpy).",
        "Install once with:",
        "  python3 -m pip install grpcio==1.67.1 grpcio-tools==1.67.1 soundfile==0.12.1 numpy==1.26.4 tqdm==4.67.1",
      ].join("\n");
    }

    // Resolve bundled NVIDIA BNR client script
    const candidates = [
      resolve(process.cwd(), "server/resources/nvidia-bnr/scripts/bnr.py"),
      resolve(dirname(new URL(import.meta.url).pathname), "../../resources/nvidia-bnr/scripts/bnr.py"),
      resolve(dirname(new URL(import.meta.url).pathname), "../../../server/resources/nvidia-bnr/scripts/bnr.py"),
    ];
    const script = candidates.find((p) => existsSync(p));
    if (!script) return "Error: bundled NVIDIA BNR client script not found in server/resources/nvidia-bnr/scripts/bnr.py.";

    const intensity = Math.min(1, Math.max(0, Number(args.intensity ?? 1)));
    const sampleRate = Number(args.sample_rate) === 16000 ? 16000 : 48000;
    const r = spawnSync(py, [
      script,
      "--preview-mode",
      "--ssl-mode", "TLS",
      "--target", "grpc.nvcf.nvidia.com:443",
      "--function-id", "c95bfe76-c553-4975-bc18-8ef9d6e2666b",
      "--api-key", key,
      "--input", input,
      "--output", out,
      "--streaming", "False",
      "--sample-rate", String(sampleRate),
      "--intensity-ratio", String(intensity),
    ], { encoding: "utf-8", timeout: 10 * 60 * 1000, cwd: dirname(script) });

    const stdout = (r.stdout || "").trim();
    const stderr = (r.stderr || "").trim();
    if (r.status !== 0) {
      return `Error: BNR failed.\n${stderr || stdout || `exit ${r.status}`}`.slice(0, 4000);
    }
    if (!existsSync(out)) {
      return `Error: BNR finished but output file was not created.\n${stdout}\n${stderr}`.slice(0, 4000);
    }
    return [
      "Audio denoised and saved.",
      `  input   ${input}`,
      `  output  ${out}`,
      `  intensity ${intensity}`,
      "",
      stdout || "BNR completed.",
    ].join("\n");
  },
};
