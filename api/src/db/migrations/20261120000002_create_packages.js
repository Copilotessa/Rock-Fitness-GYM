export async function up(knex) {
  await knex.schema.createTable('packages', (t) => {
    t.increments('id');
    t.string('name', 100).notNullable();
    t.enu('gender', ['male', 'female', 'any']).notNullable().defaultTo('any');
    t.enu('period', ['monthly', 'quarterly', 'half_yearly', 'yearly']).notNullable();
    t.decimal('price', 10, 2).notNullable();
    t.boolean('active').notNullable().defaultTo(true);
    t.timestamps(true, true);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('packages');
}
