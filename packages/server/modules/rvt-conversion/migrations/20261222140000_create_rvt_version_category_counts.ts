import type { Knex } from 'knex'

const tableName = 'rvt_version_category_counts'

export async function up(knex: Knex): Promise<void> {
  const hasTable = await knex.schema.hasTable(tableName)
  if (hasTable) return

  await knex.schema.createTable(tableName, (table) => {
    table.string('id', 10).primary()
    table.string('projectId', 64).notNullable()
    table.string('modelId', 64).nullable()
    table.string('jobId', 64).nullable()
    table.string('ingestionId', 128).nullable()
    table.string('versionId', 64).nullable()
    table.string('status', 32).notNullable()
    table.jsonb('categoryCounts').notNullable()
    table.string('sourceFormat', 16).notNullable().defaultTo('rvt')
    table.text('verificationNote').nullable()
    table
      .timestamp('createdAt', { precision: 3, useTz: true })
      .notNullable()
      .defaultTo(knex.fn.now())
    table
      .timestamp('updatedAt', { precision: 3, useTz: true })
      .notNullable()
      .defaultTo(knex.fn.now())

    table.index(['projectId', 'modelId'], `${tableName}_project_model_idx`)
    table.index(['projectId', 'jobId'], `${tableName}_project_job_idx`)
    table.index(['status', 'updatedAt'], `${tableName}_status_updated_at_idx`)
  })

  await knex.raw(
    `CREATE UNIQUE INDEX "${tableName}_version_id_unique_idx" ON "${tableName}" ("versionId") WHERE "versionId" IS NOT NULL`
  )
  await knex.raw(
    `CREATE UNIQUE INDEX "${tableName}_job_ingestion_unique_idx" ON "${tableName}" ("projectId", "jobId", "ingestionId") WHERE "ingestionId" IS NOT NULL AND "versionId" IS NULL AND "status" = 'pending_ingestion'`
  )
}

export async function down(knex: Knex): Promise<void> {
  const hasTable = await knex.schema.hasTable(tableName)
  if (hasTable) {
    await knex.schema.dropTable(tableName)
  }
}
