import { mkdir, copyFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const packageRoot = path.resolve(__dirname, '..')

const assetsToCopy = [
  {
    source: path.join(
      packageRoot,
      'modules/progress/java/ProgressPlanMppExtractor.java'
    ),
    target: path.join(
      packageRoot,
      'dist/modules/progress/java/ProgressPlanMppExtractor.java'
    )
  },
  {
    source: path.join(
      packageRoot,
      'modules/model-validation/assets/模型导入基础校验报告_模板.docx'
    ),
    target: path.join(
      packageRoot,
      'dist/modules/model-validation/assets/模型导入基础校验报告_模板.docx'
    )
  }
]

for (const asset of assetsToCopy) {
  await mkdir(path.dirname(asset.target), { recursive: true })
  await copyFile(asset.source, asset.target)
}
