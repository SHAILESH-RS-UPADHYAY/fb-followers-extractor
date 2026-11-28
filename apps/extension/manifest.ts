import { defineManifest } from "@crxjs/vite-plugin";
import pkg from "./package.json" with { type: "json" };

export default defineManifest((config) => ({
  manifest_version: 3,
  name:
    config.command === "serve"
      ? "[DEV] Audience Ledger — FB Followers Extractor"
      : "Audience Ledger — FB Followers Extractor",
  version: pkg.version,
  description:
    "Zero-token local extractor for Facebook followers and following lists with chunked JSON and CSV exports.",
  permissions: [
    "storage",
    "tabs",
    "scripting",
    "sidePanel",
    "downloads",
    "alarms",
    "unlimitedStorage",
  ],
  host_permissions: ["https://*.facebook.com/*"],
  action: {
    default_title: "Open Followers Extractor",
    default_icon: {
      "16": "icons/icon-16.png",
      "48": "icons/icon-48.png",
      "128": "icons/icon-128.png",
    },
  },
  side_panel: {
    default_path: "src/sidepanel/index.html",
  },
  background: {
    service_worker: "src/background/index.ts",
    type: "module",
  },
  icons: {
    "16": "icons/icon-16.png",
    "48": "icons/icon-48.png",
    "128": "icons/icon-128.png",
  },
}));
