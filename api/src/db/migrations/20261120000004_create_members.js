export async function up(knex) {
  await knex.schema.createTable('members', (t) => {
    t.increments('id');
    t.string('member_code', 20).nullable().unique();
    t.string('name', 100).notNullable();
    t.string('relative_name', 100).nullable();
    t.enu('gender', ['male', 'female']).notNullable();
    t.string('phone', 30).notNullable();
    t.string('nic', 20).nullable();
    t.string('address', 255).nullable();
    t.decimal('height_cm', 5, 1).nullable();
    t.decimal('weight_kg', 5, 1).nullable();
    t.string('photo_path', 255).nullable();
    t.enu('status', ['trial', 'active', 'grace', 'expired', 'frozen', 'inactive'])
      .notNullable()
      .defaultTo('trial');
    t.boolean('blocked').notNullable().defaultTo(false);
    t.date('join_date').notNullable();
    t.string('device_user_id', 30).nullable().unique();
    t.timestamps(true, true);
    t.index(['name']);
    t.index(['phone']);
    t.index(['status']);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('members');
}
