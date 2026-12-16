import type { Knex } from 'knex'

export type ComponentProcedureRecord = {
  id: string
  projectId: string
  componentType: string
  procedureName: string
  createdByUserId: string | null
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

const tableName = 'component_procedures'

const tables = {
  componentProcedures: (db: Knex) => db<ComponentProcedureRecord>(tableName)
}

export const getComponentProcedureByIdFactory =
  (deps: { db: Knex }) =>
  async (params: {
    projectId: string
    id: string
  }): Promise<ComponentProcedureRecord | undefined> => {
    return await tables
      .componentProcedures(deps.db)
      .where('projectId', params.projectId)
      .andWhere('id', params.id)
      .first()
  }

export const findDuplicateComponentProcedureFactory =
  (deps: { db: Knex }) =>
  async (params: {
    projectId: string
    componentType: string
    procedureName: string
    excludeId?: string
  }): Promise<ComponentProcedureRecord | undefined> => {
    const query = tables
      .componentProcedures(deps.db)
      .where('projectId', params.projectId)
      .andWhere('componentType', params.componentType)
      .andWhere('procedureName', params.procedureName)

    if (params.excludeId) {
      query.andWhereNot('id', params.excludeId)
    }

    return await query.first()
  }

export const listComponentProceduresPageFactory =
  (deps: { db: Knex }) =>
  async (params: {
    projectId: string
    componentType?: string | null
    search?: string | null
    offset: number
    limit: number
  }) => {
    const baseQuery = tables
      .componentProcedures(deps.db)
      .where('projectId', params.projectId)

    const filteredQuery = baseQuery.clone()
    if (params.componentType?.trim()) {
      filteredQuery.andWhere('componentType', params.componentType.trim())
    }
    if (params.search?.trim()) {
      const searchPattern = `%${params.search.trim()}%`
      filteredQuery.andWhere(function () {
        this.whereILike('componentType', searchPattern).orWhereILike(
          'procedureName',
          searchPattern
        )
      })
    }

    const [totalAllRow, totalCountRow, componentTypeRows, items] = await Promise.all([
      baseQuery.clone().count<{ count: string | number }>('* as count').first(),
      filteredQuery.clone().count<{ count: string | number }>('* as count').first(),
      baseQuery
        .clone()
        .distinct('componentType')
        .orderBy('componentType', 'asc')
        .select('componentType'),
      filteredQuery
        .clone()
        .orderBy('createdAt', 'desc')
        .orderBy('componentType', 'desc')
        .orderBy('procedureName', 'desc')
        .orderBy('id', 'desc')
        .offset(params.offset)
        .limit(params.limit)
    ])

    return {
      items,
      totalCount: Number(totalCountRow?.count ?? 0),
      totalAll: Number(totalAllRow?.count ?? 0),
      componentTypes: componentTypeRows
        .map((r) => r.componentType)
        .filter((t): t is string => Boolean(t && t.trim()))
    }
  }

export const listComponentProcedureOptionsFactory =
  (deps: { db: Knex }) =>
  async (params: {
    projectId: string
  }): Promise<{
    componentTypes: string[]
    proceduresByType: Record<string, string[]>
  }> => {
    const rows = await tables
      .componentProcedures(deps.db)
      .where('projectId', params.projectId)
      .orderBy('createdAt', 'asc')
      .orderBy('id', 'asc')
      .select('componentType', 'procedureName')

    const componentTypes: string[] = []
    const typeSet = new Set<string>()
    const proceduresByType: Record<string, string[]> = {}

    for (const row of rows) {
      const type = (row.componentType || '').trim()
      const name = (row.procedureName || '').trim()
      if (!type || !name) continue

      if (!typeSet.has(type)) {
        typeSet.add(type)
        componentTypes.push(type)
        proceduresByType[type] = []
      }
      if (!proceduresByType[type].includes(name)) {
        proceduresByType[type].push(name)
      }
    }

    return { componentTypes, proceduresByType }
  }

export const listExistingKeysForProjectFactory =
  (deps: { db: Knex }) =>
  async (params: { projectId: string }): Promise<Set<string>> => {
    const rows = await tables
      .componentProcedures(deps.db)
      .where('projectId', params.projectId)
      .select('componentType', 'procedureName')

    const keys = new Set<string>()
    for (const row of rows) {
      keys.add(`${row.componentType}\u0000${row.procedureName}`)
    }
    return keys
  }

export const insertComponentProcedureFactory =
  (deps: { db: Knex }) =>
  async (item: ComponentProcedureRecord): Promise<void> => {
    await tables.componentProcedures(deps.db).insert(item)
  }

export const insertComponentProceduresBatchFactory =
  (deps: { db: Knex }) =>
  async (items: ComponentProcedureRecord[]): Promise<void> => {
    if (!items.length) return
    const chunkSize = 500
    for (let i = 0; i < items.length; i += chunkSize) {
      const chunk = items.slice(i, i + chunkSize)
      await tables
        .componentProcedures(deps.db)
        .insert(chunk)
        .onConflict(['projectId', 'componentType', 'procedureName'])
        .ignore()
    }
  }

export const updateComponentProcedureFactory =
  (deps: { db: Knex }) =>
  async (params: {
    projectId: string
    id: string
    item: Pick<
      ComponentProcedureRecord,
      'componentType' | 'procedureName' | 'updatedAt'
    >
  }): Promise<number> => {
    return await tables
      .componentProcedures(deps.db)
      .where('projectId', params.projectId)
      .andWhere('id', params.id)
      .update(params.item)
  }

export const deleteComponentProcedureFactory =
  (deps: { db: Knex }) =>
  async (params: { projectId: string; id: string }): Promise<number> => {
    return await tables
      .componentProcedures(deps.db)
      .where('projectId', params.projectId)
      .andWhere('id', params.id)
      .delete()
  }
