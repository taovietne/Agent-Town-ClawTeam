import { NextResponse } from "next/server";

import { createLogger } from "@/lib/logger";

const log = createLogger("api/internal/models");

export async function GET() {
  try {
    const response = await fetch("http://127.0.0.1:3000/api/agents/discover", {
      cache: "no-store",
    });

    if (!response.ok) {
      return NextResponse.json({ models: [] }, { status: response.status });
    }

    const payload = (await response.json()) as { agents?: Array<{ model?: string }> };
    const models = Array.from(
      new Set(
        (payload.agents ?? [])
          .map((agent) => (typeof agent.model === "string" ? agent.model.trim() : ""))
          .filter(Boolean),
      ),
    ).map((model) => {
      const [provider, id] = model.includes("/") ? model.split("/", 2) : ["", model];
      return {
        id,
        provider,
      };
    });

    return NextResponse.json({ models });
  } catch (error) {
    log.error("GET failed", error);
    return NextResponse.json({ models: [], error: "failed to load models" }, { status: 500 });
  }
}
