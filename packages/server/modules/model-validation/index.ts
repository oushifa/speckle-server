import type { SpeckleModule } from '@/modules/shared/helpers/typeHelper'
import { moduleLogger } from '@/observability/logging'
import { modelValidationRouterFactory } from '@/modules/model-validation/rest/router'

const modelValidationModule: SpeckleModule = {
  init({ app }) {
    moduleLogger.info('📋 Init model-validation module')
    app.use(modelValidationRouterFactory())
  }
}

export default modelValidationModule
