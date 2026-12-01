export async function up(knex) {
  await knex.schema.createTable('attendance', (t) => {
    t.increments('id');
    t.integer('member_id').unsigned().nullable().references('members.id').onDelete('SET NULL');
    t.integer('device_user_id').notNullable();
    t.datetime('checked_in_at').notNullable();
    t.enu('member_status_at_checkin', ['active', 'inactive', 'unknown']).notNullable();
    t.timestamps(true, true);
    t.unique(['device_user_id', 'checked_in_at']);
    t.index(['member_id']);
    t.index(['checked_in_at']);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('attendance');
}
