export async function up(knex) {
  await knex.schema.createTable('device_commands', (t) => {
    t.increments('id');
    t.string('type', 20).notNullable();
    t.integer('member_id').unsigned().nullable().references('members.id').onDelete('SET NULL');
    t.string('device_user_id', 30).notNullable();
    t.enu('status', ['pending', 'done', 'failed']).notNullable().defaultTo('pending');
    t.string('error_message', 255).nullable();
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.datetime('completed_at').nullable();
    t.index(['status']);
    t.index(['member_id']);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('device_commands');
}
