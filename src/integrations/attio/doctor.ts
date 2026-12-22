import { Api } from "telegram";
import {
  chatDisplayName,
  client,
  connect,
  dialogFolders,
  disconnect,
  flagEnabled,
  loadDialogFilters,
  numFlag,
  out,
  requireEnv
} from "../../cli/runtime";
import * as attio from "./client";

// ── doctor ──────────────────────────────────────────────────────

type CheckStatus = "pass" | "fail" | "warn" | "skip";

interface DoctorCheck {
  name: string;
  status: CheckStatus;
  detail?: string;
  data?: Record<string, unknown>;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

const REQUIRED_ENV = ["TELEGRAM_API_ID", "TELEGRAM_API_HASH", "TELEGRAM_SESSION", "ATTIO_API_KEY"] as const;

// Reports presence only (booleans), never values. A `<NAME>_FILE` secret path counts as present.
function envPresence(): Record<string, boolean> {
  const presence: Record<string, boolean> = {};
  for (const name of REQUIRED_ENV) {
    presence[name] = Boolean(process.env[name] || process.env[`${name}_FILE`]);
  }
  return presence;
}

function envCheck(): DoctorCheck {
  const presence = envPresence();
  const missing = REQUIRED_ENV.filter((name) => !presence[name]);
  return {
    name: "env",
    status: missing.length > 0 ? "fail" : "pass",
    detail: missing.length > 0
      ? `missing required environment: ${missing.join(", ")}`
      : "required environment is present",
    data: presence,
  };
}

async function telegramDoctorCheck(): Promise<DoctorCheck> {
  try {
    await connect();
    const me = await client.getMe() as Api.User;
    const filters = dialogFolders(await loadDialogFilters());
    return {
      name: "telegram",
      status: "pass",
      detail: "connected and fetched dialog filters",
      data: {
        id: me.id.toString(),
        username: me.username,
        displayName: chatDisplayName(me),
        folderCount: filters.length,
      },
    };
  } catch (err) {
    return {
      name: "telegram",
      status: "fail",
      detail: errorMessage(err),
    };
  } finally {
    await disconnect();
  }
}

async function attioDoctorCheck(limit: number): Promise<DoctorCheck> {
  try {
    attio.initAttio(requireEnv("ATTIO_API_KEY"));
    const associationObject = process.env["TELLATIO_ASSOCIATION_OBJECT"] || "telegram_associations";
    const identityObject = process.env["TELLATIO_IDENTITY_OBJECT"] || "telegram_identities";
    const associations = await attio.listTelegramAssociations(associationObject, limit);
    const identities = await attio.listTelegramIdentities(identityObject, limit);
    const associationCounts = associations.reduce<Record<string, number>>((acc, association) => {
      acc[association.status] = (acc[association.status] || 0) + 1;
      return acc;
    }, {});
    const identityCounts = identities.reduce<Record<string, number>>((acc, identity) => {
      acc[identity.status] = (acc[identity.status] || 0) + 1;
      return acc;
    }, {});

    // Dead-target scan: an approved association/identity whose CRM target record
    // was deleted or merged in Attio still reports status "approved" but silently
    // stops syncing (the note write 404s or is skipped). Flag those here.
    type TargetRef = { kind: "association" | "identity"; object: string; recordId: string; label: string };
    const refs: TargetRef[] = [];
    for (const association of associations) {
      if (association.status === "approved" && association.targetRecordId && association.targetObject) {
        refs.push({
          kind: "association",
          object: association.targetObject,
          recordId: association.targetRecordId,
          label: association.telegramChatTitle,
        });
      }
    }
    for (const identity of identities) {
      if (identity.status === "approved" && identity.targetRecordId) {
        refs.push({
          kind: "identity",
          object: "people",
          recordId: identity.targetRecordId,
          label: identity.telegramDisplayName || identity.telegramUsername || identity.telegramUserId,
        });
      }
    }

    // Dedupe existence checks by object+recordId, but keep every ref for reporting.
    const uniqueTargets = new Map<string, { object: string; recordId: string }>();
    for (const ref of refs) uniqueTargets.set(`${ref.object}:${ref.recordId}`, { object: ref.object, recordId: ref.recordId });

    const existence = new Map<string, boolean>();
    const entries = [...uniqueTargets.entries()];
    const CONCURRENCY = 8;
    for (let i = 0; i < entries.length; i += CONCURRENCY) {
      const batch = entries.slice(i, i + CONCURRENCY);
      await Promise.all(batch.map(async ([key, target]) => {
        try {
          existence.set(key, await attio.recordExists(target.object, target.recordId));
        } catch {
          // Unknown error (not a 404) — assume alive so we never false-flag a dead target.
          existence.set(key, true);
        }
      }));
    }

    const deadTargets = refs
      .filter((ref) => existence.get(`${ref.object}:${ref.recordId}`) === false)
      .map((ref) => ({ kind: ref.kind, object: ref.object, recordId: ref.recordId, label: ref.label }));

    return {
      name: "attio",
      status: deadTargets.length > 0 ? "warn" : "pass",
      detail: deadTargets.length > 0
        ? `${deadTargets.length} approved target(s) point to a deleted/merged Attio record — repoint with ${"`"}identities upsert${"`"}/${"`"}associations upsert${"`"}`
        : "queried association and identity objects; all approved targets resolve",
      data: {
        associationObject,
        identityObject,
        associationCounts,
        identityCounts,
        approvedTargetsChecked: uniqueTargets.size,
        deadTargetCount: deadTargets.length,
        deadTargets,
      },
    };
  } catch (err) {
    return {
      name: "attio",
      status: "fail",
      detail: errorMessage(err),
    };
  }
}

async function cmdDoctor(flags: Record<string, string>): Promise<void> {
  const checks: DoctorCheck[] = [envCheck()];
  const limit = numFlag(flags, "limit", 500);

  if (!flagEnabled(flags, "skip-telegram")) {
    checks.push(await telegramDoctorCheck());
  } else {
    checks.push({ name: "telegram", status: "skip" });
  }

  if (!flagEnabled(flags, "skip-attio")) {
    checks.push(await attioDoctorCheck(limit));
  } else {
    checks.push({ name: "attio", status: "skip" });
  }

  const overall = checks.some((check) => check.status === "fail")
    ? "fail"
    : checks.some((check) => check.status === "warn")
      ? "warn"
      : "pass";

  out({ overall, checks });
}

export { cmdDoctor };
