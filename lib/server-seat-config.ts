import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

import type { PersistedSeatConfig } from "@/lib/persistence";

const DATA_DIR = path.join(os.homedir(), ".openclaw", "agent-town");
const SEAT_CONFIG_PATH = path.join(DATA_DIR, "seat-configs.json");

export async function loadServerSeatConfigs(): Promise<PersistedSeatConfig[]> {
  try {
    const raw = await fs.readFile(SEAT_CONFIG_PATH, "utf-8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PersistedSeatConfig[]) : [];
  } catch {
    return [];
  }
}

export async function saveServerSeatConfigs(configs: PersistedSeatConfig[]): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(SEAT_CONFIG_PATH, JSON.stringify(configs, null, 2), "utf-8");
}
