import * as attio from "./client";
import { normalizeAssociationName } from "./association";
import { runLocal, requireEnv, connect, disconnect, refreshActiveBanList } from "../../cli/runtime";

async function runAttio(operation: () => Promise<void>): Promise<unknown> {
  return runLocal(async () => {
    attio.initAttio(requireEnv("ATTIO_API_KEY"));
    await operation();
  });
}

async function runTelegramAndAttio(operation: () => Promise<void>): Promise<unknown> {
  return runLocal(async () => {
    attio.initAttio(requireEnv("ATTIO_API_KEY"));
    try {
      await connect();
      await refreshActiveBanList();
      await operation();
    } finally {
      await disconnect();
    }
  });
}

function compactText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function uniqueStrings(values: Array<string | undefined>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const value of values) {
    const trimmed = value?.trim();
    if (!trimmed) continue;
    const key = normalizeAssociationName(trimmed);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }

  return result;
}


export { runAttio, runTelegramAndAttio, compactText, uniqueStrings };
