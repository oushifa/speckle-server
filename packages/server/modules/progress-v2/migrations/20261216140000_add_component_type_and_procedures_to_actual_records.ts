import type { Knex } from 'knex'

const tableName = 'project_progress_v2_actual_records'

export async function up(knex: Knex): Promise<void> {
  const hasTable = await knex.schema.hasTable(tableName)
  if (!hasTable) return

  const hasComponentType = await knex.schema.hasColumn(tableName, 'componentType')
  const hasProcedures = await knex.schema.hasColumn(tableName, 'procedures')

  if (!hasComponentType || !hasProcedures) {
    await knex.schema.alterTable(tableName, (table) => {
      if (!hasComponentType) {
        table.string('componentType', 255).nullable()
      }
      if (!hasProcedures) {
        table.jsonb('procedures').notNullable().defaultTo('[]')
      }
    })
  }
}

export async function down(knex: Knex): Promise<void> {
  const hasTable = await knex.schema.hasTable(tableName)
  if (!hasTable) return

  const hasComponentType = await knex.schema.hasColumn(tableName, 'componentType')
  const hasProcedures = await knex.schema.hasColumn(tableName, 'procedures')

  if (hasComponentType || hasProcedures) {
    await knex.schema.alterTable(tableName, (table) => {
      if (hasComponentType) table.dropColumn('componentType')
      if (hasProcedures) table.dropColumn('procedures')
    })
  }
}
