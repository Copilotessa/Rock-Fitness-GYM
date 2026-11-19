export async function up(knex) {
  await knex.schema.createTable('memberships', (t) => {
    t.increments('id');
    t.integer('member_id').unsigned().notNullable().references('id').inTable('members');
    t.integer('package_id').unsigned().notNullable().references('id').inTable('packages');
    t.integer('trainer_id').unsigned().nullable().references('id').inTable('trainers');
    t.decimal('admission_fee', 10, 2).notNullable().defaultTo(0);
    t.decimal('monthly_fee', 10, 2).notNullable().defaultTo(0);
    t.decimal('trainer_fee', 10, 2).notNullable().defaultTo(0);
    t.decimal('trainer_commission_pct', 5, 2).notNullable().defaultTo(0);
    t.date('start_date').notNullable();
    t.date('expiry_date').nullable(); // set when the first fee is saved
    t.boolean('is_current').notNullable().defaultTo(true);
    t.timestamps(true, true);
    t.index(['member_id', 'is_current']);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('memberships');
}
