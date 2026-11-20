export async function up(knex) {
  await knex.schema.createTable('accounts', (t) => {
    t.increments('id');
    t.string('name', 80).notNullable();
    t.enu('type', ['cash', 'bank']).notNullable();
    t.decimal('opening_balance', 12, 2).notNullable().defaultTo(0);
    t.boolean('active').notNullable().defaultTo(true);
    t.timestamps(true, true);
  });
  await knex('accounts').insert({ name: 'Cash book', type: 'cash' });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('accounts');
}
