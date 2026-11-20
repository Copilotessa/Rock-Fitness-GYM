export async function up(knex) {
  await knex.schema.createTable('coupons', (t) => {
    t.increments('id');
    t.string('code', 40).notNullable().unique();
    t.enu('type', ['percent', 'flat']).notNullable();
    t.decimal('value', 10, 2).notNullable();
    t.date('expires_on').nullable();
    t.integer('usage_limit').unsigned().nullable();
    t.integer('used_count').unsigned().notNullable().defaultTo(0);
    t.boolean('active').notNullable().defaultTo(true);
    t.timestamps(true, true);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('coupons');
}
