export async function up(knex) {
  await knex.schema.createTable('notes', (t) => {
    t.increments('id');
    t.integer('member_id').unsigned().notNullable().references('id').inTable('members');
    t.integer('author_id').unsigned().notNullable().references('id').inTable('users');
    t.text('text').notNullable();
    t.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
  });
}

export async function down(knex) {
  await knex.schema.dropTableIfExists('notes');
}
