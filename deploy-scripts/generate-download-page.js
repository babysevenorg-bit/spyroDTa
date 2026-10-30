#!/usr/bin/env node
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve, join } from "node:path";

const PROJECT_ROOT = resolve(import.meta.dirname, "..");
const DEPLOY_PUBLIC = resolve(PROJECT_ROOT, "deploy", "public");
const TEMPLATE = resolve(PROJECT_ROOT, "deploy-scripts", "index.template.html");
const MANIFEST = resolve(PROJECT_ROOT, "deploy-scripts", "release-manifest.json");

const release = JSON.parse(readFileSync(MANIFEST, "utf8"));
const { version, repository, assets } = release;
if (!/^\d+\.\d+\.\d+$/.test(version || "")) {
  throw new Error(`Invalid release version in ${MANIFEST}`);
}
if (!/^[^/]+\/[^/]+$/.test(repository || "")) {
  throw new Error(`Invalid GitHub repository in ${MANIFEST}`);
}

const releaseBase = `https://github.com/${repository}/releases/download/v${version}`;
const assetUrl = (filename) => `${releaseBase}/${encodeURIComponent(filename)}`;
const requiredKeys = ["appImage", "debian", "windows", "macos"];
for (const key of requiredKeys) {
  const asset = assets?.[key];
  if (!asset || !asset.name.includes(version) || !/^[a-f0-9]{64}$/.test(asset.sha256 || "")) {
    throw new Error(`Invalid or mixed-release asset '${key}' in ${MANIFEST}`);
  }
}
for (const asset of Object.values(assets)) {
  if (!asset.name.includes(version) || !/^[a-f0-9]{64}$/.test(asset.sha256 || "")) {
    throw new Error(`Invalid or mixed-release asset '${asset.name}' in ${MANIFEST}`);
  }
}

const substitutions = {
  VERSION: version,
  DATE: release.date,
  APP_IMAGE_FILE: assets.appImage.name,
  APP_IMAGE_URL: assetUrl(assets.appImage.name),
  APP_IMAGE_SIZE: assets.appImage.size,
  APP_IMAGE_SHA: assets.appImage.sha256,
  DEB_FILE: assets.debian.name,
  DEB_URL: assetUrl(assets.debian.name),
  DEB_SIZE: assets.debian.size,
  DEB_SHA: assets.debian.sha256,
  WINDOWS_INSTALLER_NAME: assets.windows.name,
  WINDOWS_INSTALLER_URL: assetUrl(assets.windows.name),
  WINDOWS_INSTALLER_SIZE: assets.windows.size,
  WINDOWS_INSTALLER_SHA: assets.windows.sha256,
  MACOS_INSTALLER_NAME: assets.macos.name,
  MACOS_INSTALLER_URL: assetUrl(assets.macos.name),
  MACOS_INSTALLER_SIZE: assets.macos.size,
  MACOS_INSTALLER_SHA: assets.macos.sha256,
  CHECKSUMS_URL: assetUrl("SHA256SUMS"),
};

const template = readFileSync(TEMPLATE, "utf8");
const html = template.replace(/\{\{([A-Z0-9_]+)\}\}/g, (match, key) => {
  if (!(key in substitutions)) throw new Error(`Unknown template placeholder ${match}`);
  return substitutions[key];
});
const unresolved = html.match(/\{\{[^}]+\}\}/g);
if (unresolved) throw new Error(`Unresolved placeholders: ${[...new Set(unresolved)].join(", ")}`);

const checksums = Object.values(assets)
  .map((asset) => `${asset.sha256}  ${asset.name}`)
  .join("\n") + "\n";

mkdirSync(DEPLOY_PUBLIC, { recursive: true });
writeFileSync(join(PROJECT_ROOT, "index.html"), html);
writeFileSync(join(DEPLOY_PUBLIC, "index.html"), html);
writeFileSync(join(PROJECT_ROOT, "SHA256SUMS"), checksums);
writeFileSync(join(DEPLOY_PUBLIC, "SHA256SUMS"), checksums);

console.log(`Generated download page for v${version} from ${repository}`);
console.log("  index.html and SHA256SUMS updated in repository root and deploy/public");
