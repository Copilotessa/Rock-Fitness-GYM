export async function up(knex) {
  await knex.schema.alterTable('registration_requests', (t) => {
    t.string('proof_image_path', 255).nullable().alter();
  });
}

export async function down(knex) {
  await knex.schema.alterTable('registration_requests', (t) => {
    t.string('proof_image_path', 255).notNullable().alter();
  });
}
