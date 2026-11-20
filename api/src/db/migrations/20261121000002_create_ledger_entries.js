// Append-only. credit = money in, debit = money out. No code updates or deletes these rows.
export async function up(knex) {
  await knex.schema.createTable('ledger_entries', (t) => {
    t.increments('id');
    t.integer('account_id').unsigned().notNullable().references('id').inTable('accounts');
    t.date('entry_date').notNullable();
    t.decimal('debit', 12, 2).notNullable().defaultTo(0);
    t.decimal('credit', 12, 2).notNullable().defaultTo(0);
    t.string('description', 255).notNullable();
    t.enu('source_type', ['payment', 'payment_reversal', 'expense', 'expense_edit']).notNullable();
    t.integer('source_id').unsigned().notNullable();
    t.integer('created_by').unsigned().nullable().references('id').inTable('users');
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.index(['account_id', 'entry_date']);
    t.index(['source_type', 'source_id']);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('ledger_entries');
}
