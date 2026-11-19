export async function up(knex) {
  await knex.schema.createTable('freezes', (t) => {
    t.increments('id');
    t.integer('membership_id').unsigned().notNullable().references('id').inTable('memberships');
    t.date('start_date').notNullable();
    t.integer('days').notNullable();
    t.string('reason', 255).nullable();
    t.integer('approved_by').unsigned().nullable().references('id').inTable('users');
    t.date('ended_on').nullable();
    t.timestamps(true, true);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('freezes');
}
