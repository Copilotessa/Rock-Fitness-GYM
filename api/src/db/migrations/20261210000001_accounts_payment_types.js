export async function up(knex) {
  await knex.raw("ALTER TABLE accounts MODIFY COLUMN type ENUM('cash','bank','mobile_wallet') NOT NULL");
  await knex.schema.alterTable('accounts', (t) => {
    t.string('provider', 40).nullable();
    t.string('account_number', 40).nullable();
  });
}

export async function down(knex) {
  await knex.schema.alterTable('accounts', (t) => {
    t.dropColumn('provider');
    t.dropColumn('account_number');
  });
  await knex.raw("ALTER TABLE accounts MODIFY COLUMN type ENUM('cash','bank') NOT NULL");
}
