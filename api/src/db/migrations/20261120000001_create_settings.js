export async function up(knex) {
  await knex.schema.createTable('settings', (t) => {
    t.string('name', 50).primary();
    t.string('value', 255).notNullable(); // JSON-encoded
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('settings');
}
