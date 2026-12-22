/* eslint-disable camelcase */
export type CategoryCounts = Record<string, number>

export type CategoryCountsParseResult =
  | { state: 'absent' }
  | { state: 'null' }
  | { state: 'valid'; value: CategoryCounts }
  | { state: 'invalid'; reason: string }

export const RVT_CATEGORY_KEY_REGEX = /^OST_[A-Za-z][A-Za-z0-9_]*$/

export type RvtCategoryMeta = {
  label: string
  group: string
}

/**
 * 91-item display lookup table aligned with Revit 2024/2026 BuiltInCategory enum.
 * Display-only; NOT a whitelist. Valid unknown OST_* keys are still saved as-is.
 */
export const RVT_CATEGORY_META: Readonly<Record<string, RvtCategoryMeta>> = {
  // 建筑
  OST_Walls: { label: '墙', group: '建筑' },
  OST_StackedWalls: { label: '叠层墙', group: '建筑' },
  OST_Cornices: { label: '墙饰条', group: '建筑' },
  OST_Doors: { label: '门', group: '建筑' },
  OST_Windows: { label: '窗', group: '建筑' },
  OST_Floors: { label: '楼板', group: '建筑' },
  OST_Roofs: { label: '屋顶', group: '建筑' },
  OST_Ceilings: { label: '天花板', group: '建筑' },
  OST_Columns: { label: '建筑柱', group: '建筑' },
  OST_CurtainWallPanels: { label: '幕墙嵌板', group: '建筑' },
  OST_CurtainWallMullions: { label: '幕墙竖梃', group: '建筑' },
  OST_Fascia: { label: '封檐板', group: '建筑' },
  OST_RoofSoffit: { label: '屋檐底板', group: '建筑' },
  OST_Gutter: { label: '檐沟', group: '建筑' },
  OST_Stairs: { label: '楼梯', group: '建筑' },
  OST_StairsRuns: { label: '楼梯梯段', group: '建筑' },
  OST_StairsLandings: { label: '楼梯平台', group: '建筑' },
  OST_StairsSupports: { label: '楼梯支撑', group: '建筑' },
  OST_StairsRailing: { label: '栏杆扶手', group: '建筑' },
  OST_RailingHandRail: { label: '扶手', group: '建筑' },
  OST_RailingTopRail: { label: '顶部扶栏', group: '建筑' },
  OST_Ramps: { label: '坡道', group: '建筑' },
  // 空间
  OST_Rooms: { label: '房间', group: '空间' },
  OST_Areas: { label: '面积', group: '空间' },
  OST_MEPSpaces: { label: '机电空间', group: '空间' },
  // 装修与设备
  OST_Furniture: { label: '家具', group: '装修与设备' },
  OST_FurnitureSystems: { label: '家具系统', group: '装修与设备' },
  OST_Casework: { label: '橱柜', group: '装修与设备' },
  OST_SpecialityEquipment: { label: '专用设备', group: '装修与设备' },
  OST_FoodServiceEquipment: { label: '餐饮设备', group: '装修与设备' },
  // 通用
  OST_GenericModel: { label: '常规模型', group: '通用' },
  OST_Mass: { label: '体量', group: '通用' },
  OST_Parts: { label: '零件', group: '通用' },
  // 场地
  OST_Site: { label: '场地', group: '场地' },
  OST_Topography: { label: '地形表面', group: '场地' },
  OST_Toposolid: { label: '地形实体', group: '场地' },
  OST_Hardscape: { label: '硬质景观', group: '场地' },
  OST_Parking: { label: '停车场', group: '场地' },
  OST_Planting: { label: '植物', group: '场地' },
  OST_Entourage: { label: '环境配景', group: '场地' },
  // 结构
  OST_StructuralColumns: { label: '结构柱', group: '结构' },
  OST_StructuralFraming: { label: '结构框架（梁、支撑等）', group: '结构' },
  OST_StructuralFoundation: { label: '结构基础', group: '结构' },
  OST_StructuralTruss: { label: '结构桁架', group: '结构' },
  OST_StructuralFramingSystem: { label: '梁系统', group: '结构' },
  OST_StructConnections: { label: '结构连接', group: '结构' },
  OST_StructConnectionPlates: { label: '结构连接板', group: '结构' },
  OST_StructConnectionBolts: { label: '结构连接螺栓', group: '结构' },
  OST_StructConnectionWelds: { label: '结构连接焊缝', group: '结构' },
  OST_StructConnectionAnchors: { label: '结构连接锚栓', group: '结构' },
  OST_EdgeSlab: { label: '楼板边缘', group: '结构' },
  OST_Rebar: { label: '钢筋', group: '结构' },
  OST_AreaRein: { label: '区域钢筋', group: '结构' },
  OST_PathRein: { label: '路径钢筋', group: '结构' },
  OST_FabricAreas: { label: '钢筋网区域', group: '结构' },
  OST_FabricReinforcement: { label: '钢筋网片', group: '结构' },
  // 暖通
  OST_MechanicalEquipment: { label: '机械设备', group: '暖通' },
  OST_DuctCurves: { label: '风管', group: '暖通' },
  OST_FlexDuctCurves: { label: '软风管', group: '暖通' },
  OST_DuctFitting: { label: '风管管件', group: '暖通' },
  OST_DuctAccessory: { label: '风管附件', group: '暖通' },
  OST_DuctTerminal: { label: '风口', group: '暖通' },
  OST_DuctInsulations: { label: '风管隔热层', group: '暖通' },
  OST_DuctLinings: { label: '风管内衬', group: '暖通' },
  // 给排水与消防
  OST_PipeCurves: { label: '管道', group: '给排水与消防' },
  OST_FlexPipeCurves: { label: '软管', group: '给排水与消防' },
  OST_PipeFitting: { label: '管件', group: '给排水与消防' },
  OST_PipeAccessory: { label: '管道附件', group: '给排水与消防' },
  OST_PipeInsulations: { label: '管道隔热层', group: '给排水与消防' },
  OST_PlumbingFixtures: { label: '卫浴装置', group: '给排水与消防' },
  OST_PlumbingEquipment: { label: '给排水设备', group: '给排水与消防' },
  OST_Sprinklers: { label: '消防喷头', group: '给排水与消防' },
  // 电气
  OST_ElectricalEquipment: { label: '电气设备', group: '电气' },
  OST_ElectricalFixtures: { label: '电气装置', group: '电气' },
  OST_LightingFixtures: { label: '照明灯具', group: '电气' },
  OST_LightingDevices: { label: '照明装置', group: '电气' },
  OST_Conduit: { label: '电线管', group: '电气' },
  OST_ConduitFitting: { label: '电线管配件', group: '电气' },
  OST_CableTray: { label: '电缆桥架', group: '电气' },
  OST_CableTrayFitting: { label: '电缆桥架配件', group: '电气' },
  OST_Wire: { label: '导线', group: '电气' },
  // 弱电
  OST_DataDevices: { label: '数据设备', group: '弱电' },
  OST_CommunicationDevices: { label: '通信设备', group: '弱电' },
  OST_TelephoneDevices: { label: '电话设备', group: '弱电' },
  OST_FireAlarmDevices: { label: '火灾报警设备', group: '弱电' },
  OST_SecurityDevices: { label: '安防设备', group: '弱电' },
  OST_NurseCallDevices: { label: '护士呼叫设备', group: '弱电' },
  // 机电预制
  OST_FabricationDuctwork: { label: '预制风管', group: '机电预制' },
  OST_FabricationPipework: { label: '预制管道', group: '机电预制' },
  OST_FabricationContainment: { label: '预制电气线槽', group: '机电预制' },
  OST_FabricationHangers: { label: '预制吊架', group: '机电预制' }
}

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/**
 * Validates `categoryCounts` while preserving the three distinct states:
 * - missing (`undefined`) -> `{ state: 'absent' }`
 * - `null` -> `{ state: 'null' }`
 * - `{}` or valid `{ OST_*: positiveInt }` -> `{ state: 'valid', value }`
 * - anything else -> `{ state: 'invalid', reason }`
 */
export const parseCategoryCounts = (raw: unknown): CategoryCountsParseResult => {
  if (raw === undefined) {
    return { state: 'absent' }
  }
  if (raw === null) {
    return { state: 'null' }
  }
  if (!isPlainObject(raw)) {
    return {
      state: 'invalid',
      reason: 'categoryCounts must be a plain JSON object or null.'
    }
  }

  const out: CategoryCounts = {}
  for (const [key, value] of Object.entries(raw)) {
    if (!RVT_CATEGORY_KEY_REGEX.test(key)) {
      return {
        state: 'invalid',
        reason: `Invalid categoryCounts key "${key}": must match ${RVT_CATEGORY_KEY_REGEX.source}.`
      }
    }
    if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      !Number.isInteger(value) ||
      !Number.isSafeInteger(value) ||
      value <= 0
    ) {
      return {
        state: 'invalid',
        reason: `Invalid categoryCounts value for "${key}": must be a positive safe integer.`
      }
    }
    out[key] = value
  }

  return { state: 'valid', value: out }
}

export const resolveJobFileType = (
  sourceFileName: string | null | undefined
): string => {
  const name = (sourceFileName || '').trim()
  const idx = name.lastIndexOf('.')
  if (idx < 0 || idx === name.length - 1) return ''
  return name.slice(idx + 1).toLowerCase()
}

export const isRvtJob = (job: {
  sourceFileName?: string | null
  sourceApplication?: string | null
}): boolean => {
  const ext = resolveJobFileType(job.sourceFileName)
  if (ext) return ext === 'rvt'
  const app = (job.sourceApplication || '').toLowerCase()
  return app.includes('rvt') || app.includes('revit')
}
