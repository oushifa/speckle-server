import type { Knex } from 'knex'

const tableName = 'component_procedures'

export async function up(knex: Knex): Promise<void> {
  const hasTable = await knex.schema.hasTable(tableName)
  if (!hasTable) {
    await knex.schema.createTable(tableName, (table) => {
      table.string('id', 32).primary()
      table.string('projectId').notNullable()
      table.string('componentType', 255).notNullable()
      table.string('procedureName', 255).notNullable()
      table.string('createdByUserId', 255).nullable()
      table.string('createdBy', 255).notNullable().defaultTo('')
      table
        .timestamp('createdAt', { precision: 3, useTz: true })
        .notNullable()
        .defaultTo(knex.fn.now())
      table
        .timestamp('updatedAt', { precision: 3, useTz: true })
        .notNullable()
        .defaultTo(knex.fn.now())

      table.index(
        ['projectId', 'createdAt'],
        'component_procedures_project_created_at_idx'
      )
      table.unique(['projectId', 'componentType', 'procedureName'], {
        indexName: 'component_procedures_project_type_name_unique'
      })
    })
  }
}

export async function down(knex: Knex): Promise<void> {
  const hasTable = await knex.schema.hasTable(tableName)
  if (!hasTable) return
  await knex.schema.dropTable(tableName)
}
