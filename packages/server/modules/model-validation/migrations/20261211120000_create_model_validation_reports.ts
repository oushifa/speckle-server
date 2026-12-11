import type { Knex } from 'knex'

const tableName = 'model_validation_reports'

export async function up(knex: Knex): Promise<void> {
  const hasTable = await knex.schema.hasTable(tableName)
  if (hasTable) return

  await knex.schema.createTable(tableName, (table) => {
    table.string('id', 10).primary()
    table.string('reportNo', 64).notNullable()
    table
      .string('projectId', 10)
      .notNullable()
      .references('id')
      .inTable('streams')
      .onDelete('cascade')
    table
      .string('modelId', 10)
      .nullable()
      .references('id')
      .inTable('branches')
      .onDelete('set null')
    table
      .string('versionId', 10)
      .nullable()
      .references('id')
      .inTable('commits')
      .onDelete('set null')
    table.string('objectId', 64).notNullable()
    table.string('fileUploadId', 10).nullable()
    table.string('modelName', 512).notNullable()
    table.string('fileFormat', 32).nullable()
    table.bigInteger('fileSize').nullable()
    table.string('declaredDiscipline', 64).notNullable().defaultTo('auto')
    table.jsonb('sourceCounts').nullable()
    table.string('status', 32).notNullable()
    table.integer('durationMs').nullable()
    table.integer('totalElements').nullable()
    table.integer('passedChecks').nullable()
    table.integer('failedChecks').nullable()
    table.integer('dataIssueCount').nullable()
    table.integer('spatialIssueCount').nullable()
    table.jsonb('summaryJson').nullable()
    table.string('docxObjectKey', 512).nullable()
    table.string('csvDataObjectKey', 512).nullable()
    table.string('csvSpatialObjectKey', 512).nullable()
    table.text('errorMessage').nullable()
    table.string('creator', 64).notNullable()
    table.string('updater', 64).notNullable()
    table
      .timestamp('createdAt', { precision: 3, useTz: true })
      .notNullable()
      .defaultTo(knex.fn.now())
    table
      .timestamp('updatedAt', { precision: 3, useTz: true })
      .notNullable()
      .defaultTo(knex.fn.now())

    table.index(
      ['projectId', 'modelId', 'createdAt'],
      'model_validation_reports_project_model_created_at_idx'
    )
    table.index(
      ['projectId', 'versionId', 'createdAt'],
      'model_validation_reports_project_version_created_at_idx'
    )
    table.unique(['reportNo'], {
      indexName: 'model_validation_reports_report_no_unique'
    })
  })
}

export async function down(knex: Knex): Promise<void> {
  const hasTable = await knex.schema.hasTable(tableName)
  if (!hasTable) return

  await knex.schema.dropTable(tableName)
}
