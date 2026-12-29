import { db } from "../db.ts";

type AuditMetadata = Record<string, string | number | boolean | null>;

/** Records security-relevant events without storing passwords, tokens or secrets. */
export async function writeAuditLog(
    actorUserId: number | null,
    action: string,
    entityType: string,
    entityId: number | null,
    metadata: AuditMetadata = {},
    ipAddress: string | null = null
): Promise<void> {
    await db.run(
        `INSERT INTO audit_log
            (actor_user_id, action, entity_type, entity_id, metadata_json, ip_address)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [actorUserId, action, entityType, entityId, JSON.stringify(metadata), ipAddress]
    );
}
