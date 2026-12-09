import type { Knex } from 'knex'

const tableName = 'monthly_payment_request_edit_logs'

export async function up(knex: Knex): Promise<void> {
  const hasTable = await knex.schema.hasTable(tableName)
  if (!hasTable) {
    await knex.schema.createTable(tableName, (table) => {
      table.string('id', 10).primary()
      table.string('measurementId', 10).notNullable().index()
      table.string('projectId', 10).notNullable().index()
      table.string('operatorId', 64).notNullable()
      table.string('operatorName', 255).notNullable()
      table.text('editReason').nullable()
      table.jsonb('changes').notNullable().defaultTo('[]')
      table
        .timestamp('createdAt', { precision: 3, useTz: true })
        .notNullable()
        .defaultTo(knex.fn.now())
      table.index(
        ['measurementId', 'createdAt'],
        'idx_mpr_edit_logs_measurement_created'
      )
    })
  }
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists(tableName)
}
