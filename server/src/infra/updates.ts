const REPO_OWNER = "lingzi3628-dot";
const REPO_NAME = "spyro-studio";
const LATEST_RELEASE_API = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`;
const RELEASES_PAGE = `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases`;
const CACHE_MS = 60 * 60 * 1000;

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion?: string;
  releaseUrl?: string;
  releaseName?: string;
  publishedAt?: string;
  updateAvailable: boolean;
  checkedAt: number;
  unavailable?: boolean;
}

let cached: UpdateCheckResult | undefined;

function versionParts(value: string): number[] | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/i.exec(value.trim());
  return match ? match.slice(1, 4).map(Number) : undefined;
}

export function isNewerVersion(candidate: string, current: string): boolean {
  const next = versionParts(candidate);
  const installed = versionParts(current);
  if (!next || !installed) return false;
  for (let i = 0; i < 3; i++) {
    if (next[i] !== installed[i]) return next[i] > installed[i];
  }
  return false;
}

export async function checkForUpdate(currentVersion: string, force = false): Promise<UpdateCheckResult> {
  const now = Date.now();
  if (!force && cached && cached.currentVersion === currentVersion && now - cached.checkedAt < CACHE_MS) {
    return cached;
  }
  try {
    const response = await fetch(LATEST_RELEASE_API, {
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}`);
    const release = await response.json() as {
      tag_name?: unknown;
      html_url?: unknown;
      name?: unknown;
      published_at?: unknown;
      draft?: unknown;
      prerelease?: unknown;
    };
    const latestVersion = typeof release.tag_name === "string" ? release.tag_name.replace(/^v/i, "") : "";
    const url = typeof release.html_url === "string" ? release.html_url : "";
    const validReleaseUrl = /^https:\/\/github\.com\/lingzi3628-dot\/spyro-studio\/releases\/(?:tag\/[^/?#]+|latest)$/.test(url)
      ? url
      : RELEASES_PAGE;
    cached = {
      currentVersion,
      latestVersion: latestVersion || undefined,
      releaseUrl: validReleaseUrl,
      releaseName: typeof release.name === "string" && release.name.trim() ? release.name.trim() : undefined,
      publishedAt: typeof release.published_at === "string" ? release.published_at : undefined,
      updateAvailable: !release.draft && !release.prerelease && isNewerVersion(latestVersion, currentVersion),
      checkedAt: now,
    };
    return cached;
  } catch {
    // Update checks must never prevent Spyro from starting or chatting.
    cached = { currentVersion, updateAvailable: false, checkedAt: now, unavailable: true };
    return cached;
  }
}
