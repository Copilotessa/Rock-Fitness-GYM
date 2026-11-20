export async function up(knex) {
  await knex.schema.createTable('fee_payments', (t) => {
    t.increments('id');
    t.integer('member_id').unsigned().notNullable().references('id').inTable('members');
    t.integer('membership_id').unsigned().notNullable().references('id').inTable('memberships');
    t.enu('kind', ['cycle', 'balance']).notNullable().defaultTo('cycle');
    t.date('paid_on').notNullable();
    t.date('cycle_to').nullable(); // expiry after this payment (cycle payments only)
    t.date('expiry_before').nullable(); // expiry before this payment, restored on reversal
    t.decimal('admission_fee', 10, 2).notNullable().defaultTo(0);
    t.decimal('base_fee', 10, 2).notNullable().defaultTo(0);
    t.decimal('trainer_fee', 10, 2).notNullable().defaultTo(0);
    t.decimal('discount', 10, 2).notNullable().defaultTo(0);
    t.integer('coupon_id').unsigned().nullable().references('id').inTable('coupons');
    t.integer('discount_by').unsigned().nullable().references('id').inTable('users');
    t.decimal('late_fee', 10, 2).notNullable().defaultTo(0);
    t.decimal('late_waived', 10, 2).notNullable().defaultTo(0);
    t.decimal('amount_due', 10, 2).notNullable();
    t.decimal('paid', 10, 2).notNullable();
    t.decimal('waived', 10, 2).notNullable().defaultTo(0);
    t.decimal('balance', 10, 2).notNullable().defaultTo(0);
    t.decimal('commission', 10, 2).notNullable().defaultTo(0); // trainer commission, fixed at payment time
    t.integer('account_id').unsigned().notNullable().references('id').inTable('accounts');
    t.integer('received_by').unsigned().notNullable().references('id').inTable('users');
    t.string('note', 255).nullable();
    t.timestamp('reversed_at').nullable();
    t.integer('reversed_by').unsigned().nullable().references('id').inTable('users');
    t.string('reverse_reason', 255).nullable();
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    t.index(['member_id', 'kind']);
    t.index(['paid_on']);
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('fee_payments');
}
