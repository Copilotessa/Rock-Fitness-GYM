export async function up(knex) {
  await knex.schema.createTable('registration_requests', (t) => {
    t.increments('id');
    t.string('name', 100).notNullable();
    t.string('relative_name', 100).nullable();
    t.enu('gender', ['male', 'female']).notNullable();
    t.string('phone', 30).notNullable();
    t.string('nic', 20).nullable();
    t.string('address', 255).nullable();
    t.float('height_cm').nullable();
    t.float('weight_kg').nullable();
    t.integer('package_id').unsigned().notNullable().references('id').inTable('packages');
    t.integer('account_id').unsigned().notNullable().references('id').inTable('accounts');
    t.decimal('amount_due', 12, 2).notNullable();
    t.string('proof_image_path', 255).notNullable();
    t.enu('status', ['pending', 'approved', 'rejected']).notNullable().defaultTo('pending');
    t.string('rejection_reason', 255).nullable();
    t.integer('member_id').unsigned().nullable().references('id').inTable('members');
    t.integer('reviewed_by').unsigned().nullable().references('id').inTable('users');
    t.datetime('reviewed_at').nullable();
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.index(['status']);
    t.index(['phone']);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('registration_requests');
}
