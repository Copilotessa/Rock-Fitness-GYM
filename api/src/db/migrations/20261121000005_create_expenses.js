export async function up(knex) {
  await knex.schema.createTable('expense_heads', (t) => {
    t.increments('id');
    t.string('name', 80).notNullable().unique();
    t.boolean('active').notNullable().defaultTo(true);
  });
  await knex('expense_heads').insert(
    ['Rent', 'Electricity', 'Salaries', 'Equipment', 'Maintenance', 'Other'].map((name) => ({ name })),
  );
  await knex.schema.createTable('expenses', (t) => {
    t.increments('id');
    t.integer('head_id').unsigned().notNullable().references('id').inTable('expense_heads');
    t.integer('account_id').unsigned().notNullable().references('id').inTable('accounts');
    t.date('expense_date').notNullable();
    t.string('description', 255).notNullable();
    t.decimal('amount', 12, 2).notNullable();
    t.integer('created_by').unsigned().notNullable().references('id').inTable('users');
    t.integer('updated_by').unsigned().nullable().references('id').inTable('users');
    t.timestamps(true, true);
    t.index(['expense_date']);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('expenses');
  await knex.schema.dropTableIfExists('expense_heads');
}
