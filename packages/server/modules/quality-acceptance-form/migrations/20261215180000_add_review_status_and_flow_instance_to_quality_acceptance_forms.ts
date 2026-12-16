import type { Knex } from 'knex'

const tableName = 'quality_acceptance_forms'
const reviewStatusColumn = 'reviewStatus'
const reviewStatusIndex = 'quality_acceptance_forms_review_status_idx'
const flowInstanceColumn = 'flowInstanceId'
const flowInstanceIndex = 'quality_acceptance_forms_flow_instance_id_idx'

const indexExists = async (
  knex: Knex,
  table: string,
  index: string
): Promise<boolean> => {
  const res = await knex.raw(
    `SELECT 1
       FROM pg_indexes
      WHERE schemaname = current_schema()
        AND tablename = ?
        AND indexname = ?`,
    [table, index]
  )
  return (res?.rows?.length ?? 0) > 0
}

export async function up(knex: Knex): Promise<void> {
  const hasTable = await knex.schema.hasTable(tableName)
  if (!hasTable) return

  const hasReviewStatusCol = await knex.schema.hasColumn(tableName, reviewStatusColumn)
  if (!hasReviewStatusCol) {
    await knex.schema.alterTable(tableName, (table) => {
      table.string(reviewStatusColumn, 32).nullable()
    })

    // 存量历史数据默认视作已审批通过，避免阻塞月度验工，且绝不删除任何存量数据
    await knex(tableName)
      .whereNull(reviewStatusColumn)
      .update({
        [reviewStatusColumn]: 'APPROVED'
      })

    await knex.raw(`
      ALTER TABLE "${tableName}"
      ALTER COLUMN "${reviewStatusColumn}" SET DEFAULT 'DRAFT',
      ALTER COLUMN "${reviewStatusColumn}" SET NOT NULL
    `)

    if (!(await indexExists(knex, tableName, reviewStatusIndex))) {
      await knex.schema.alterTable(tableName, (table) => {
        table.index([reviewStatusColumn], reviewStatusIndex)
      })
    }
  }

  const hasFlowInstanceCol = await knex.schema.hasColumn(tableName, flowInstanceColumn)
  if (!hasFlowInstanceCol) {
    await knex.schema.alterTable(tableName, (table) => {
      table.string(flowInstanceColumn, 10).nullable()
    })

    if (!(await indexExists(knex, tableName, flowInstanceIndex))) {
      await knex.schema.alterTable(tableName, (table) => {
        table.index([flowInstanceColumn], flowInstanceIndex)
      })
    }
  }
}

export async function down(knex: Knex): Promise<void> {
  const hasTable = await knex.schema.hasTable(tableName)
  if (!hasTable) return

  const hasFlowInstanceCol = await knex.schema.hasColumn(tableName, flowInstanceColumn)
  if (hasFlowInstanceCol) {
    if (await indexExists(knex, tableName, flowInstanceIndex)) {
      await knex.schema.alterTable(tableName, (table) => {
        table.dropIndex([flowInstanceColumn], flowInstanceIndex)
      })
    }
    await knex.schema.alterTable(tableName, (table) => {
      table.dropColumn(flowInstanceColumn)
    })
  }

  const hasReviewStatusCol = await knex.schema.hasColumn(tableName, reviewStatusColumn)
  if (hasReviewStatusCol) {
    if (await indexExists(knex, tableName, reviewStatusIndex)) {
      await knex.schema.alterTable(tableName, (table) => {
        table.dropIndex([reviewStatusColumn], reviewStatusIndex)
      })
    }
    await knex.schema.alterTable(tableName, (table) => {
      table.dropColumn(reviewStatusColumn)
    })
  }
}
