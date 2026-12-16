/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Optional } from '@speckle/shared'
import knex from '@/db/knex'
import type { BaseMetaRecord } from '@/modules/core/helpers/meta'
import type { Knex } from 'knex'
import { reduce } from 'lodash-es'

type BaseInnerSchemaConfig<T extends string, C extends string> = {
  /**
   * Table name
   */
  name: T
  /**
   * Get `knex(tableName)` QueryBuilder instance. Use the generic argument to type the results of the query.
   */
  knex: <TResult = any>(db?: Knex) => Knex.QueryBuilder<any, TResult>
  /**
   * Get names of table columns. The names can be prefixed with the table name or not, depending
   * on whether `withoutTablePrefix` was set when accessing the helper.
   */
  col: {
    [colName in C]: string
  }

  /**
   * Build a "col AS alias" definition that can be used in .select() calls and .where() clauses
   */
  colAs<A extends string>(colName: C, alias: A): Knex.Raw

  /**
   * Use in .select() calls when selecting joined tables to ensure all table's rows get collected into a single
   * array and held in a key identified by name.
   *
   * Make sure the rows of this table are grouped, otherwise this aggregation won't work
   */
  groupArray(name: string): Knex.Raw

  /**
   * All of the column names in an array
   */
  cols: string[]
}

type BaseSchemaConfig<BC extends BaseInnerSchemaConfig<any, any>> = BC & {
  /**
   * Return schema helper with custom configuration options
   */
  with: (params?: SchemaConfigParams) => BC

  /**
   * Helper with withoutTablePrefix set to true
   */
  withoutTablePrefix: BC

  /**
   * Alias to withoutTablePrefix - omits table prefixes from final strings. Useful in UPDATE
   * queries.
   */
  short: BC
}

type InnerSchemaConfig<
  T extends string,
  C extends string,
  M extends Optional<MetaSchemaConfig<any, any, any>>
> = BaseInnerSchemaConfig<T, C> & {
  /**
   * Associated meta table helper, if any
   */
  meta: M
}

export type SchemaConfig<
  T extends string,
  C extends string,
  M extends Optional<MetaSchemaConfig<any, any, any>>
> = BaseSchemaConfig<InnerSchemaConfig<T, C, M>>

type MetaInnerSchemaConfig<
  T extends string,
  C extends string,
  MK extends string
> = BaseInnerSchemaConfig<T, keyof BaseMetaRecord | C> & {
  /**
   * Get meta keys individually
   */
  metaKey: {
    [keyName in MK]: keyName
  }

  /**
   * Get all available meta keys
   */
  metaKeys: string[]

  /**
   * Column in the meta table that identifies an entity from the associated parent table.
   * E.g. In the users_meta table this column is 'user_id' - it identifies the user for which the meta value is stored
   */
  parentIdentityCol: string
}

export type MetaSchemaConfig<
  T extends string,
  C extends string,
  MK extends string
> = BaseSchemaConfig<MetaInnerSchemaConfig<T, C, MK>>

type SchemaConfigParams = {
  /**
   * Configure `col` properties to not have the table name prefixed. For the most part you want the prefix,
   * cause this helps in queries with JOINS (when multiple tables have a col with the same name), but you don't
   * want the prefix when triggering UPDATE queries, because the `SET <name> = <value>` syntax doesn't support
   * column names with table prefixes.
   */
  withoutTablePrefix?: boolean

  /**
   * Configure a custom table prefix that will be attached to column names. This will be relevant when you're
   * building subqueries or joining a table onto itself.
   */
  withCustomTablePrefix?: string

  /**
   * Will surround with quotes for putting directly in knex.raw() queries
   */
  quoted?: boolean
}

const createBaseInnerSchemaConfigBuilder =
  <T extends string, C extends string>(tableName: T, columns: C[]) =>
  (params: SchemaConfigParams = {}): BaseInnerSchemaConfig<T, C> => {
    const quoted = params.quoted || false
    const aliasedTableName = params.withCustomTablePrefix
      ? `${tableName} as ${params.withCustomTablePrefix}`
      : tableName

    const prefix = params.withoutTablePrefix
      ? null
      : params.withCustomTablePrefix || tableName

    const colName = (col: string, options?: Partial<{ addQuotes: boolean }>) => {
      const { addQuotes } = options || {}

      return addQuotes
        ? (prefix?.length ? `"${prefix}".` : '') + `"${col}"`
        : (prefix?.length ? `${prefix}.` : '') + `${col}`
    }

    return {
      name: aliasedTableName as T,
      knex: (db?: Knex) => (db || knex)(aliasedTableName),
      col: reduce(
        columns,
        (prev, curr) => {
          prev[curr] = colName(curr, { addQuotes: quoted })
          return prev
        },
        {} as Record<C, string>
      ),
      colAs: (col, alias) =>
        knex.raw(`${colName(col, { addQuotes: true })} AS "${alias}"`),
      groupArray: (name) =>
        knex.raw(
          `array_agg(row_to_json(${
            (prefix?.length ? prefix + '.' : '') + '*'
          })) as "${name}"`
        ),
      cols: columns.map((c) => colName(c, { addQuotes: quoted }))
    }
  }

/**
 * Create table schema helper
 * @param tableName
 * @param columns
 */
export function buildTableHelper<
  T extends string,
  C extends string,
  M extends Optional<MetaSchemaConfig<any, any, any>>
>(tableName: T, columns: C[], metaTable?: M): SchemaConfig<T, C, M> {
  const buildBaseConfig = createBaseInnerSchemaConfigBuilder(tableName, columns)
  const buildInnerConfig = (
    params: SchemaConfigParams = {}
  ): InnerSchemaConfig<T, C, M> => ({
    ...buildBaseConfig(params),
    meta: metaTable as M
  })

  return {
    ...buildInnerConfig(),
    with: buildInnerConfig,
    withoutTablePrefix: buildInnerConfig({ withoutTablePrefix: true }),
    short: buildInnerConfig({ withoutTablePrefix: true })
  }
}

/**
 * Create meta table schema helper
 */
export function buildMetaTableHelper<
  T extends string,
  C extends string,
  MK extends string
>(
  tableName: T,
  extraColumns: C[],
  metaKeys: MK[],
  parentIdentityCol: C
): MetaSchemaConfig<T, C, MK> {
  const baseColumns: Array<keyof BaseMetaRecord> = [
    'key',
    'value',
    'createdAt',
    'updatedAt'
  ]
  const buildBaseConfig = createBaseInnerSchemaConfigBuilder(tableName, [
    ...extraColumns,
    ...baseColumns
  ])

  const buildInnerMetaConfig = (
    params: SchemaConfigParams = {}
  ): MetaInnerSchemaConfig<T, C, MK> => ({
    ...buildBaseConfig(params),
    metaKeys,
    metaKey: reduce(
      [...metaKeys, ...baseColumns],
      (prev, curr) => {
        prev[curr] = curr
        return prev
      },
      {} as Record<keyof BaseMetaRecord | MK, keyof BaseMetaRecord | MK>
    ) as { [keyName in MK]: keyName },
    parentIdentityCol
  })

  return {
    ...buildInnerMetaConfig(),
    with: buildInnerMetaConfig,
    withoutTablePrefix: buildInnerMetaConfig({ withoutTablePrefix: true }),
    short: buildInnerMetaConfig({ withoutTablePrefix: true })
  }
}

/*
 * TABLE HELPERS
 * The generated helpers are used like this:
 *
 * Streams.name - TableName
 * Streams.col.id - Get column names
 * Streams.knex() - Get knex() instance for this specific table
 *
 * Streams.with({...}) - configure helper, e.g. disable table name being prefixed to col names:
 * Streams.with({withoutTablePrefix: true}).col.id
 *
 * Streams.withoutTablePrefix.col.id - Shorthand for accessing columns without the table prefix
 *
 * META TABLE HELPERS
 * Largely the same, but also hold extra props like `metaKeys` that store allowed meta keys
 */

export const StreamsMeta = buildMetaTableHelper(
  'streams_meta',
  ['streamId', 'key', 'value', 'createdAt', 'updatedAt'],
  ['onboardingBaseStream'],
  'streamId'
)

export const Streams = buildTableHelper(
  'streams',
  [
    'id',
    'name',
    'type',
    'address',
    'progress',
    'startDate',
    'endDate',
    'responsible',
    'status',
    'timeZone',
    'projectNumber',
    'contractCode',
    'contractName',
    'employer',
    'contractor',
    'constructionUnit',
    'supervisionUnit',
    'projectGuid',
    'bidSection',
    'contractPrice',
    'description',
    'clonedFrom',
    'createdAt',
    'updatedAt',
    'allowPublicComments',
    'workspaceId',
    'regionKey',
    'visibility',
    'usage',
    'businessUnit',
    'businessUnitName',
    'companyId',
    'companyName',
    'projectPackageItemguid'
  ],
  StreamsMeta
)

export const StreamAcl = buildTableHelper('stream_acl', [
  'userId',
  'resourceId',
  'role'
])

export const StreamFavorites = buildTableHelper('stream_favorites', [
  'streamId',
  'userId',
  'createdAt',
  'cursor'
])

export const UsersMetaFlags = ['presentationsFeatureNudgeDismissed'] as const

type UsersMetaFlag = (typeof UsersMetaFlags)[number]

export const isUsersMetaFlag = (key: string): key is UsersMetaFlag => {
  return UsersMetaFlags.includes(key as UsersMetaFlag)
}

export const UsersMeta = buildMetaTableHelper(
  'users_meta',
  ['userId', 'key', 'value', 'createdAt', 'updatedAt'],
  [
    ...UsersMetaFlags,
    'isOnboardingFinished',
    'onboardingStreamId',
    'activeWorkspace',
    'isProjectsActive',
    'newWorkspaceExplainerDismissed',
    'speckleConBannerDismissed',
    'intelligenceCommunityStandUpBannerDismissed',
    'speckleCon25BannerDismissed',
    'legacyProjectsExplainerCollapsed',
    // Used in tests
    'foo',
    'bar'
  ],
  'userId'
)

export const Users = buildTableHelper(
  'users',
  [
    'id',
    'suuid',
    'createdAt',
    'name',
    'bio',
    'company',
    'email',
    'verified',
    'avatar',
    'profiles',
    'passwordDigest',
    'ip',
    'phone'
  ],
  UsersMeta
)

export const ServerAcl = buildTableHelper('server_acl', ['userId', 'role'])

export const Comments = buildTableHelper('comments', [
  'id',
  'streamId',
  'authorId',
  'createdAt',
  'updatedAt',
  'text',
  'screenshot',
  'data',
  'archived',
  'parentComment'
])

export const CommentLinks = buildTableHelper('comment_links', [
  'commentId',
  'resourceId',
  'resourceType'
])

export const CommentViews = buildTableHelper('comment_views', [
  'commentId',
  'userId',
  'viewedAt'
])

export const ServerInvites = buildTableHelper('server_invites', [
  'id',
  'target',
  'inviterId',
  'createdAt',
  'updatedAt',
  'message',
  'resource',
  'token'
])

export const PasswordResetTokens = buildTableHelper('pwdreset_tokens', [
  'id',
  'email',
  'createdAt'
])

export const RefreshTokens = buildTableHelper('refresh_tokens', [
  'id',
  'tokenDigest',
  'appId',
  'userId',
  'createdAt',
  'lifespan'
])

export const AuthorizationCodes = buildTableHelper('authorization_codes', [
  'id',
  'appId',
  'userId',
  'challenge',
  'createdAt',
  'lifespan'
])

export const ApiTokens = buildTableHelper('api_tokens', [
  'id',
  'tokenDigest',
  'owner',
  'name',
  'lastChars',
  'revoked',
  'lifespan',
  'createdAt',
  'lastUsed'
])

export const PersonalApiTokens = buildTableHelper('personal_api_tokens', [
  'tokenId',
  'userId'
])

export const EmbedApiTokens = buildTableHelper('embed_api_tokens', [
  'tokenId',
  'projectId',
  'userId',
  'resourceIdString'
])

export const UserServerAppTokens = buildTableHelper('user_server_app_tokens', [
  'appId',
  'userId',
  'tokenId'
])

export const TokenScopes = buildTableHelper('token_scopes', ['tokenId', 'scopeName'])

export const EmailVerifications = buildTableHelper('email_verifications', [
  'id',
  'email',
  'createdAt',
  'used',
  'code'
])

export const ServerAccessRequests = buildTableHelper('server_access_requests', [
  'id',
  'requesterId',
  'resourceType',
  'resourceId',
  'createdAt',
  'updatedAt'
])

export const Activity = buildTableHelper('activity', [
  'id',
  'contextResourceId',
  'contextResourceType',
  'eventType',
  'userId',
  'payload',
  'createdAt'
])

export const StreamActivity = buildTableHelper('stream_activity', [
  'streamId',
  'time',
  'resourceType',
  'resourceId',
  'actionType',
  'userId',
  'info',
  'message'
])

export const UserNotificationPreferences = buildTableHelper(
  'user_notification_preferences',
  ['userId', 'preferences']
)

export const AppNotifications = buildTableHelper('app_notifications', [
  'id',
  'userId',
  'projectId',
  'title',
  'content',
  'targetUrl',
  'isRead',
  'createdAt',
  'updatedAt'
])

export const Commits = buildTableHelper('commits', [
  'id',
  'referencedObject',
  'author',
  'message',
  'createdAt',
  'sourceApplication',
  'totalChildrenCount',
  'parents'
])

export const StreamCommits = buildTableHelper('stream_commits', [
  'streamId',
  'commitId'
])

export const BranchCommits = buildTableHelper('branch_commits', [
  'branchId',
  'commitId'
])

export const ModelFolders = buildTableHelper('model_folders', [
  'id',
  'streamId',
  'parentFolderId',
  'name',
  'createdAt',
  'updatedAt'
])

export const ModelFolderModels = buildTableHelper('model_folder_models', [
  'folderId',
  'modelId',
  'streamId',
  'createdAt'
])

export const BoqItems = buildTableHelper('boq_items', [
  'id',
  'projectId',
  'parentId',
  'type',
  'code',
  'name',
  'unit',
  'quantity',
  'price',
  'amount',
  'reviewQuantity',
  'changeQuantity',
  'reviewPrice',
  'reviewAmount',
  'sortOrder',
  'depth',
  'createdAt',
  'updatedAt'
])

export const ApprovalFlowDefinitions = buildTableHelper('approval_flow_definitions', [
  'id',
  'templateId',
  'projectId',
  'name',
  'resourceType',
  'isActive',
  'version',
  'previousVersionId',
  'triggerConfig',
  'effectConfig',
  'formSchema',
  'createdBy',
  'createdAt',
  'updatedAt'
])

export const ApprovalFlowBindings = buildTableHelper('approval_flow_bindings', [
  'id',
  'projectId',
  'subjectType',
  'subjectId',
  'subjectTable',
  'subjectKey',
  'definitionId',
  'templateId',
  'currentInstanceId',
  'currentRoundNo',
  'status',
  'lastSubmittedAt',
  'lastSubmittedBy',
  'lastReturnedAt',
  'lastReturnedBy',
  'finishedAt',
  'metadata',
  'createdAt',
  'updatedAt',
  'creator',
  'updater'
])

export const ApprovalFlowInstances = buildTableHelper('approval_flow_instances', [
  'id',
  'bindingId',
  'roundNo',
  'definitionId',
  'templateId',
  'definitionVersion',
  'projectId',
  'resourceType',
  'resourceId',
  'formData',
  'subjectSnapshot',
  'flowSnapshot',
  'status',
  'currentStep',
  'createdBy',
  'createdAt',
  'updatedAt'
])

export const ApprovalFlowActions = buildTableHelper('approval_flow_actions', [
  'id',
  'instanceId',
  'stepId',
  'action',
  'fromStatus',
  'toStatus',
  'comment',
  'metadata',
  'actorId',
  'createdAt'
])

export const ApprovalFlowDefinitionSteps = buildTableHelper(
  'approval_flow_definition_steps',
  [
    'id',
    'definitionId',
    'name',
    'stepIndex',
    'approverIds',
    'requiredApprovals',
    'timeoutHours',
    'createdAt'
  ]
)

export const ApprovalFlowInstanceSteps = buildTableHelper(
  'approval_flow_instance_steps',
  [
    'id',
    'instanceId',
    'definitionStepId',
    'name',
    'stepIndex',
    'status',
    'approverIds',
    'requiredApprovals',
    'approvedByIds',
    'stepSnapshot',
    'startedAt',
    'dueAt',
    'completedAt',
    'createdAt'
  ]
)

export const ApprovalFlowInstanceStepFormSnapshots = buildTableHelper(
  'approval_flow_instance_step_form_snapshots',
  [
    'id',
    'instanceId',
    'stepId',
    'stepIndex',
    'snapshotType',
    'sourceType',
    'sourceId',
    'triggeredBy',
    'actionId',
    'formSnapshot',
    'createdAt'
  ]
)

export const UnifiedWorkSyncRecords = buildTableHelper('unified_work_sync_records', [
  'id',
  'instanceId',
  'taskId',
  'systemCode',
  'stepIndex',
  'approverId',
  'account',
  'status',
  'errorType',
  'errorMessage',
  'errorDetail',
  'attempts',
  'lastAttemptAt',
  'createdAt',
  'updatedAt'
])

export const Branches = buildTableHelper('branches', [
  'id',
  'streamId',
  'authorId',
  'name',
  'description',
  'approveStatus',
  'projectId',
  'createdAt',
  'updatedAt'
])

export const QualityAcceptanceForms = buildTableHelper('quality_acceptance_forms', [
  'id',
  'name',
  'boqItemId',
  'code',
  'inspectionLotNumber',
  'acceptancePart',
  'acceptanceContent',
  'actualStartDate',
  'actualFinishDate',
  'inspector',
  'attachments',
  'processAttachments',
  'creator',
  'project_id',
  'workVolume',
  'unit',
  'BIM',
  'timeZone',
  'approveStatus',
  'reviewStatus',
  'flowInstanceId',
  'occupiedMeasurementId',
  'createdAt',
  'updatedAt'
])

export const MonthlyMeasurements = buildTableHelper('monthly_measurements', [
  'id',
  'project_id',
  'unit',
  'code',
  'baseDate',
  'approveStatus',
  'flowInstanceId',
  'creator',
  'roundName',
  'startDate',
  'endDate',
  'contractCode',
  'paymentPhase',
  'detailedDescription',
  'createdAt',
  'updatedAt'
])

export const MonthlyMeasurementDetails = buildTableHelper(
  'monthly_measurement_details',
  [
    'id',
    'measurementId',
    'acceptanceAttachments',
    'supervisionOpinion',
    'supervisionAuditor',
    'supervisionDate',
    'headquartersOpinion',
    'headquartersAuditor',
    'headquartersDate',
    'investmentOpinion',
    'investmentAuditor',
    'investmentDate',
    'ownerOpinion',
    'ownerAuditor',
    'ownerDate',
    'createdAt',
    'updatedAt'
  ]
)

export const MonthlyPaymentDetails = buildTableHelper('monthly_payment_details', [
  'id',
  'measurementId',
  'paymentAttachments',
  'extraPayItems',
  'interimPayProgress',
  'migrantWorkerSalary',
  'interimRemark',
  'contractorSign',
  'supervisionSign',
  'preparerSign',
  'interimSignDate',
  'createdAt',
  'updatedAt'
])

export const MonthlyPaymentRequests = buildTableHelper('monthly_payment_requests', [
  'id',
  'measurementId',
  'requestAttachments',
  'lastCumulativePayment',
  'contractAmount',
  'contractorPayAmt',
  'supervisionPayAmt',
  'headquartersPayAmt',
  'investmentPayAmt',
  'contractPayAmt',
  'leaderPayAmt',
  'reqContractorOpinion',
  'reqContractorAuditor',
  'reqContractorDate',
  'reqSupervisionOpinion',
  'reqSupervisionAuditor',
  'reqSupervisionDate',
  'reqHeadquartersOpinion',
  'reqHeadquartersAuditor',
  'reqHeadquartersDate',
  'reqInvestmentOpinion',
  'reqInvestmentAuditor',
  'reqInvestmentDate',
  'reqContractOpinion',
  'reqContractAuditor',
  'reqContractDate',
  'reqLeaderOpinion',
  'reqLeaderAuditor',
  'reqLeaderDate',
  'createdAt',
  'updatedAt'
])

export const MonthlyPaymentRequestEditLogs = buildTableHelper(
  'monthly_payment_request_edit_logs',
  [
    'id',
    'measurementId',
    'projectId',
    'operatorId',
    'operatorName',
    'editReason',
    'changes',
    'createdAt'
  ]
)

export const MonthlyMeasurementItems = buildTableHelper('monthly_measurement_items', [
  'id',
  'measurementId',
  'boqItemId',
  'boqCode',
  'boqName',
  'boqParentId',
  'boqDepth',
  'isSummaryRow',
  'sortIndex',
  'uom',
  'pendingTotalQty',
  'approvedCumulativeQty',
  'measuredQty',
  'price',
  'remark',
  'sourceAcceptanceIds',
  'contractorQty',
  'supervisionQty',
  'headquartersQty',
  'investmentQty',
  'contractorPayAmt',
  'investmentPayAmt',
  'contractPayAmt',
  'leaderPayAmt',
  'createdAt',
  'updatedAt'
])

export const ScheduledTasks = buildTableHelper('scheduled_tasks', [
  'taskName',
  'lockExpiresAt'
])

export const Objects = buildTableHelper('objects', [
  'id',
  'speckleType',
  'totalChildrenCount',
  'totalChildrenCountByDepth',
  'createdAt',
  'data',
  'streamId'
])

export const FileUploads = buildTableHelper('file_uploads', [
  'id',
  'streamId',
  'branchName',
  'userId',
  'modelId',
  'fileName',
  'fileType',
  'fileSize',
  'uploadComplete',
  'uploadDate',
  'convertedStatus',
  'convertedLastUpdate',
  'convertedMessage',
  'convertedCommitId',
  'performanceData'
])

export const ServerAppsScopes = buildTableHelper('server_apps_scopes', [
  'appId',
  'scopeName'
])

export const ServerApps = buildTableHelper('server_apps', [
  'id',
  'secret',
  'name',
  'description',
  'termsAndConditionsLink',
  'logo',
  'public',
  'trustByDefault',
  'authorId',
  'createdAt',
  'redirectUrl'
])

export const Scopes = buildTableHelper('scopes', ['name', 'description', 'public'])

export const TokenResourceAccess = buildTableHelper('token_resource_access', [
  'tokenId',
  'resourceType',
  'resourceId'
])

export const AutomationFunctionRuns = buildTableHelper('automation_function_runs', [
  'id',
  'runId',
  'functionReleaseId',
  'functionId',
  'elapsed',
  'status',
  'contextView',
  'statusMessage',
  'results',
  'createdAt',
  'updatedAt'
])

export const AutomationRevisionFunctions = buildTableHelper(
  'automation_revision_functions',
  ['automationRevisionId', 'functionReleaseId', 'functionInputs', 'functionId']
)

export const AutomationRevisions = buildTableHelper('automation_revisions', [
  'id',
  'automationId',
  'active',
  'createdAt',
  'userId',
  'publicKey'
])

export const AutomationTokens = buildTableHelper('automation_tokens', [
  'automationId',
  'automateToken'
])

export const AutomationRuns = buildTableHelper('automation_runs', [
  'id',
  'automationRevisionId',
  'createdAt',
  'updatedAt',
  'status',
  'executionEngineRunId'
])

export const AutomationTriggers = buildTableHelper('automation_triggers', [
  'automationRevisionId',
  'triggerType',
  'triggeringId'
])

export const AutomationRunTriggers = buildTableHelper('automation_run_triggers', [
  'automationRunId',
  'triggerType',
  'triggeringId'
])

export const Automations = buildTableHelper('automations', [
  'id',
  'name',
  'projectId',
  'enabled',
  'createdAt',
  'updatedAt',
  'userId',
  'executionEngineAutomationId',
  'isTestAutomation',
  'isDeleted'
])

export const GendoAIRenders = buildTableHelper('gendo_ai_renders', [
  'id',
  'userId',
  'projectId',
  'modelId',
  'versionId',
  'createdAt',
  'updatedAt',
  'gendoGenerationId',
  'status',
  'prompt',
  'camera',
  'baseImage',
  'responseImage'
])

export const UserEmails = buildTableHelper('user_emails', [
  'id',
  'email',
  'primary',
  'verified',
  'userId',
  'createdAt',
  'updatedAt'
])

export const UserRoles = buildTableHelper('user_roles', [
  'name',
  'description',
  'resourceTarget',
  'aclTableName',
  'weight',
  'public'
])

export const SafetyMeasures = buildTableHelper('safety_measures', [
  'id',
  'project_id',
  'unit',
  'code',
  'baseDate',
  'roundName',
  'startDate',
  'endDate',
  'boqSectionIds',
  'approveStatus',
  'flowInstanceId',
  'creator',
  'createdAt',
  'updatedAt'
])

export const SafetyMeasureDetails = buildTableHelper('safety_measure_details', [
  'id',
  'safetyMeasureId',
  'attachments',
  'supervisionOpinion',
  'supervisionAuditor',
  'supervisionDate',
  'headquartersOpinion',
  'headquartersAuditor',
  'headquartersDate',
  'engineeringOpinion',
  'engineeringAuditor',
  'engineeringDate',
  'contractOpinion',
  'contractAuditor',
  'contractDate',
  'createdAt',
  'updatedAt'
])

export const SafetyMeasureItems = buildTableHelper('safety_measure_items', [
  'id',
  'safetyMeasureId',
  'boqItemId',
  'boqCode',
  'boqName',
  'boqParentId',
  'boqDepth',
  'isSummaryRow',
  'sortIndex',
  'uom',
  'price',
  'contractQty',
  'contractAmount',
  'contractorQty',
  'contractorAmount',
  'supervisionQty',
  'supervisionAmount',
  'headquartersQty',
  'headquartersAmount',
  'engineeringQty',
  'engineeringAmount',
  'contractDeptQty',
  'contractDeptAmount',
  'remark',
  'createdAt',
  'updatedAt'
])

export { knex }
