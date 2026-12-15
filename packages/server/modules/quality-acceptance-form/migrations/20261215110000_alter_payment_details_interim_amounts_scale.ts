import type { Knex } from 'knex'

export async function up(knex: Knex): Promise<void> {
  const hasPaymentTable = await knex.schema.hasTable('monthly_payment_details')
  if (hasPaymentTable) {
    await knex.schema.alterTable('monthly_payment_details', (table) => {
      table.decimal('interimPayProgress', 20, 6).nullable().alter()
      table.decimal('migrantWorkerSalary', 20, 6).nullable().alter()
    })
  }
}

export async function down(knex: Knex): Promise<void> {
  const hasPaymentTable = await knex.schema.hasTable('monthly_payment_details')
  if (hasPaymentTable) {
    await knex.schema.alterTable('monthly_payment_details', (table) => {
      table.decimal('interimPayProgress', 20, 4).nullable().alter()
      table.decimal('migrantWorkerSalary', 20, 4).nullable().alter()
    })
  }
}
