export async function up(knex) {
  await knex.schema.createTable('audit_log', (t) => {
    t.increments('id');
    t.integer('actor_id').unsigned().nullable();
    t.string('entity', 50).notNullable();
    t.string('entity_id', 50).notNullable();
    t.string('action', 50).notNullable();
    t.json('before_json').nullable();
    t.json('after_json').nullable();
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.index(['entity', 'entity_id']);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('audit_log');
}
