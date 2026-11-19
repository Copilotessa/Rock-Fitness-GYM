export async function up(knex) {
  await knex.schema.createTable('trainers', (t) => {
    t.increments('id');
    t.string('name', 100).notNullable();
    t.string('phone', 30).nullable();
    t.boolean('is_personal_trainer').notNullable().defaultTo(false);
    t.boolean('is_gym_trainer').notNullable().defaultTo(true);
    t.enu('status', ['active', 'inactive']).notNullable().defaultTo('active');
    t.timestamps(true, true);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('trainers');
}
