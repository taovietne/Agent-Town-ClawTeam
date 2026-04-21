import { NextResponse } from "next/server";

import type { PersistedSeatConfig } from "@/lib/persistence";
import { createLogger } from "@/lib/logger";
import { loadServerSeatConfigs, saveServerSeatConfigs } from "@/lib/server-seat-config";

const log = createLogger("api/internal/seat-configs");

export async function GET() {
  try {
    const seatConfigs = await loadServerSeatConfigs();
    return NextResponse.json({ seatConfigs });
  } catch (error) {
    log.error("GET failed", error);
    return NextResponse.json({ seatConfigs: [], error: "failed to load seat configs" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { seatConfigs?: PersistedSeatConfig[] };
    const seatConfigs = Array.isArray(body.seatConfigs) ? body.seatConfigs : [];
    await saveServerSeatConfigs(seatConfigs);
    return NextResponse.json({ ok: true });
  } catch (error) {
    log.error("POST failed", error);
    return NextResponse.json({ ok: false, error: "failed to save seat configs" }, { status: 500 });
  }
}
