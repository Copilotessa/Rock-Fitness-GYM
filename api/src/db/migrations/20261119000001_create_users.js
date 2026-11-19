export async function up(knex) {
  await knex.schema.createTable('users', (t) => {
    t.increments('id');
    t.string('username', 50).notNullable().unique();
    t.string('display_name', 100).notNullable();
    t.string('password_hash', 100).notNullable();
    t.enu('role', ['owner', 'staff']).notNullable().defaultTo('staff');
    t.enu('status', ['active', 'disabled']).notNullable().defaultTo('active');
    t.timestamp('last_login_at').nullable();
    t.timestamps(true, true);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('users');
}
