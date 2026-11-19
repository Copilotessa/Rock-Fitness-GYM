import { db } from '../../db/connection.js';

/**
 * Append one row to audit_log. Pass a knex transaction as `trx` to make the
 * audit row part of the same transaction as the change it describes.
 */
export async function recordAudit(
  { actorId = null, entity, entityId, action, before = null, after = null },
  trx = db,
) {
  await trx('audit_log').insert({
    actor_id: actorId,
    entity,
    entity_id: String(entityId),
    action,
    before_json: before ? JSON.stringify(before) : null,
    after_json: after ? JSON.stringify(after) : null,
  });
}
