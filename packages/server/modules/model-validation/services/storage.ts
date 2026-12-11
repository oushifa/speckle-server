import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3'
import { getProjectObjectStorage } from '@/modules/multiregion/utils/blobStorageSelector'
import type { Readable } from 'node:stream'

const streamToBuffer = async (body: unknown): Promise<Buffer> => {
  if (!body) throw new Error('Empty S3 object body')
  if (Buffer.isBuffer(body)) return body
  if (body instanceof Uint8Array) return Buffer.from(body)
  if (
    typeof (body as { transformToByteArray?: () => Promise<Uint8Array> })
      .transformToByteArray === 'function'
  ) {
    const arr = await (
      body as { transformToByteArray: () => Promise<Uint8Array> }
    ).transformToByteArray()
    return Buffer.from(arr)
  }
  const chunks: Buffer[] = []
  for await (const chunk of body as Readable) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array))
  }
  return Buffer.concat(chunks)
}

export const buildReportArtifactKeys = (projectId: string, reportId: string) => ({
  docxObjectKey: `validation-reports/${projectId}/${reportId}/report.docx`,
  csvDataObjectKey: `validation-reports/${projectId}/${reportId}/attachment1_data_consistency.csv`,
  csvSpatialObjectKey: `validation-reports/${projectId}/${reportId}/attachment2_spatial_relation.csv`
})

export const uploadValidationArtifacts = async (params: {
  projectId: string
  reportId: string
  docxBuffer: Buffer
  csvDataBuffer: Buffer
  csvSpatialBuffer: Buffer
}): Promise<{
  docxObjectKey: string
  csvDataObjectKey: string
  csvSpatialObjectKey: string
}> => {
  const { private: storage } = await getProjectObjectStorage({
    projectId: params.projectId
  })
  const keys = buildReportArtifactKeys(params.projectId, params.reportId)

  await Promise.all([
    storage.client.send(
      new PutObjectCommand({
        Bucket: storage.bucket,
        Key: keys.docxObjectKey,
        Body: params.docxBuffer,
        ContentType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      })
    ),
    storage.client.send(
      new PutObjectCommand({
        Bucket: storage.bucket,
        Key: keys.csvDataObjectKey,
        Body: params.csvDataBuffer,
        ContentType: 'text/csv; charset=utf-8'
      })
    ),
    storage.client.send(
      new PutObjectCommand({
        Bucket: storage.bucket,
        Key: keys.csvSpatialObjectKey,
        Body: params.csvSpatialBuffer,
        ContentType: 'text/csv; charset=utf-8'
      })
    )
  ])

  return keys
}

export const downloadValidationArtifact = async (params: {
  projectId: string
  objectKey: string
}): Promise<Buffer> => {
  const { private: storage } = await getProjectObjectStorage({
    projectId: params.projectId
  })
  const res = await storage.client.send(
    new GetObjectCommand({
      Bucket: storage.bucket,
      Key: params.objectKey
    })
  )
  return await streamToBuffer(res.Body)
}
