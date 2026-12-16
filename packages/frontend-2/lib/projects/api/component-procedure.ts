export interface ComponentProcedureItem {
  id: string
  projectId: string
  componentType: string
  procedureName: string
  createdByUserId: string | null
  createdBy: string
  createdAt: string
  updatedAt: string
}

export interface ComponentProcedureListResponse {
  data: ComponentProcedureItem[]
  meta: {
    total: number
    totalAll: number
    page: number
    limit: number
    componentTypes: string[]
  }
}

export interface ComponentProcedureImportResult {
  success: boolean
  totalCount: number
  createdCount: number
  skippedCount: number
  failedCount: number
  skippedRows: string[]
  failedRows: string[]
}

export interface ComponentProcedureOptions {
  componentTypes: string[]
  proceduresByType: Record<string, string[]>
}

function parseApiError(error: unknown, fallback = '请求失败'): string {
  if (typeof error === 'object' && error !== null) {
    const errObj = error as {
      data?: { error?: string; message?: string }
      statusMessage?: string
      message?: string
    }
    const serverMsg = errObj.data?.error || errObj.data?.message
    if (serverMsg && typeof serverMsg === 'string') return serverMsg
    if (errObj.message && typeof errObj.message === 'string') return errObj.message
  }
  return fallback
}

export async function getComponentProcedureOptions(params: {
  projectId: string
  apiOrigin: string
}): Promise<ComponentProcedureOptions> {
  try {
    const res = await $fetch<{ data: ComponentProcedureOptions }>(
      new URL(
        `/api/v1/projects/${params.projectId}/component-procedures/options`,
        params.apiOrigin
      ).toString(),
      {
        method: 'GET',
        cache: 'no-store'
      }
    )
    return res.data || { componentTypes: [], proceduresByType: {} }
  } catch (err) {
    throw new Error(parseApiError(err, '获取构件-工序联动选项失败'))
  }
}

export async function listComponentProcedures(params: {
  projectId: string
  apiOrigin: string
  componentType?: string
  search?: string
  page?: number
  limit?: number
}): Promise<ComponentProcedureListResponse> {
  const url = new URL(
    `/api/v1/projects/${params.projectId}/component-procedures`,
    params.apiOrigin
  )
  url.searchParams.set('page', String(params.page ?? 1))
  url.searchParams.set('limit', String(params.limit ?? 20))
  if (params.componentType?.trim()) {
    url.searchParams.set('componentType', params.componentType.trim())
  }
  if (params.search?.trim()) {
    url.searchParams.set('search', params.search.trim())
  }

  try {
    return await $fetch<ComponentProcedureListResponse>(url.toString(), {
      method: 'GET'
    })
  } catch (err) {
    throw new Error(parseApiError(err, '获取构件-工序配置列表失败'))
  }
}

export async function createComponentProcedure(params: {
  projectId: string
  apiOrigin: string
  componentType: string
  procedureName: string
}): Promise<ComponentProcedureItem> {
  try {
    const res = await $fetch<{ data: ComponentProcedureItem }>(
      new URL(
        `/api/v1/projects/${params.projectId}/component-procedures`,
        params.apiOrigin
      ).toString(),
      {
        method: 'POST',
        body: {
          componentType: params.componentType,
          procedureName: params.procedureName
        }
      }
    )
    return res.data
  } catch (err) {
    throw new Error(parseApiError(err, '新增构件-工序配置失败'))
  }
}

export async function updateComponentProcedure(params: {
  projectId: string
  apiOrigin: string
  id: string
  componentType: string
  procedureName: string
}): Promise<ComponentProcedureItem> {
  try {
    const res = await $fetch<{ data: ComponentProcedureItem }>(
      new URL(
        `/api/v1/projects/${params.projectId}/component-procedures/${params.id}`,
        params.apiOrigin
      ).toString(),
      {
        method: 'PUT',
        body: {
          componentType: params.componentType,
          procedureName: params.procedureName
        }
      }
    )
    return res.data
  } catch (err) {
    throw new Error(parseApiError(err, '更新构件-工序配置失败'))
  }
}

export async function deleteComponentProcedure(params: {
  projectId: string
  apiOrigin: string
  id: string
}): Promise<void> {
  try {
    await $fetch(
      new URL(
        `/api/v1/projects/${params.projectId}/component-procedures/${params.id}`,
        params.apiOrigin
      ).toString(),
      {
        method: 'DELETE'
      }
    )
  } catch (err) {
    throw new Error(parseApiError(err, '删除构件-工序配置失败'))
  }
}

export async function downloadComponentProcedureTemplate(params: {
  projectId: string
  apiOrigin: string
}): Promise<void> {
  try {
    const blob = await $fetch<Blob>(
      new URL(
        `/api/v1/projects/${params.projectId}/component-procedures/import-template`,
        params.apiOrigin
      ).toString(),
      {
        method: 'GET',
        responseType: 'blob'
      }
    )
    const objectUrl = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = objectUrl
    link.download = '构件-工序配置导入模板.xlsx'
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(objectUrl)
  } catch (err) {
    throw new Error(parseApiError(err, '下载导入模板失败'))
  }
}

export async function importComponentProceduresExcel(params: {
  projectId: string
  apiOrigin: string
  file: File
}): Promise<ComponentProcedureImportResult> {
  const formData = new FormData()
  formData.append('file', params.file)

  try {
    return await $fetch<ComponentProcedureImportResult>(
      new URL(
        `/api/v1/projects/${params.projectId}/component-procedures/import-excel`,
        params.apiOrigin
      ).toString(),
      {
        method: 'POST',
        body: formData
      }
    )
  } catch (err) {
    throw new Error(parseApiError(err, '导入 Excel 失败'))
  }
}
