import type { SpeckleModule } from '@/modules/shared/helpers/typeHelper'
import { moduleLogger } from '@/observability/logging'
import { componentProcedureRouterFactory } from '@/modules/component-procedure/rest/router'

const componentProcedureModule: SpeckleModule = {
  init: async ({ app }) => {
    moduleLogger.info('Init component-procedure module')
    app.use(componentProcedureRouterFactory())
  }
}

export default componentProcedureModule
