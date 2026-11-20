// Commission belongs to the trainer on the member's membership when the payment was taken.
// A later trainer change edits the membership in place, so the payment keeps its own trainer.
export async function up(knex) {
  await knex.schema.alterTable('fee_payments', (t) => {
    t.integer('trainer_id').unsigned().nullable().references('id').inTable('trainers');
    t.index(['trainer_id', 'paid_on']);
  });
  await knex.raw(
    'UPDATE fee_payments fp JOIN memberships ms ON ms.id = fp.membership_id SET fp.trainer_id = ms.trainer_id',
  );
}

export async function down(knex) {
  await knex.schema.alterTable('fee_payments', (t) => {
    t.dropForeign('trainer_id');
    t.dropColumn('trainer_id');
  });
}
