import type {
  DeclaredDiscipline,
  DisciplineKey,
  ElementShapeKind
} from '@/modules/model-validation/services/types'

const normalizeToken = (val: string | null | undefined): string =>
  (val || '').trim().toLowerCase()

const AUXILIARY_BUILTIN_CATEGORIES = new Set([
  'ost_pipecurvescenterline',
  'ost_ductcurvescenterline',
  'ost_pipefittingcenterline',
  'ost_ductfittingcenterline',
  'ost_flexpipecurvescenterline',
  'ost_flexductcurvescenterline',
  'ost_cabletraycenterline',
  'ost_conduitcenterline',
  'ost_previewlegendcomponents',
  'ost_legendcomponents',
  'ost_pipesegments',
  'ost_cameras',
  'ost_sunpath',
  'ost_views',
  'ost_sheets',
  'ost_grids',
  'ost_levels',
  'ost_rooms',
  'ost_mepSpaces'.toLowerCase(),
  'ost_areas',
  'ost_lines',
  'ost_detailcomponents',
  'ost_textnotes',
  'ost_dimensions',
  'ost_genericanntotation',
  'ost_genericannotation',
  'ost_projectinformation',
  'ost_projectbasepoint',
  'ost_sharedbasepoint',
  'ost_iosmodelgroups',
  'ost_rvtlinks',
  'ost_importobjectstyles',
  'ost_clines',
  'ost_referenceplanes',
  'ost_scopboxes',
  'ost_volumeofinterest',
  'ost_elevationmarks',
  'ost_sections',
  'ost_callouts',
  'ost_matchline',
  'ost_rasterimages',
  'ost_materials'
])

const AUXILIARY_CATEGORY_KEYWORDS = [
  'centerline',
  'center line',
  '中心线',
  'previewlegendcomponents',
  'legend',
  '图例',
  'pipesegments',
  '管段配置',
  'camera',
  '相机',
  'sunpath',
  'sun path',
  '日光路径',
  '日光',
  'grid',
  '轴网',
  'level',
  '标高',
  'view',
  '视图',
  'sheet',
  '图纸',
  'annotation',
  '注释',
  'detail item',
  '详图项目',
  'dimension',
  '尺寸标注',
  'text note',
  '文字注释',
  'tag',
  '标记',
  'reference plane',
  '参照平面',
  'scope box',
  '范围框',
  'room',
  '房间',
  'space',
  '空间',
  'area',
  '面积',
  'project information',
  '项目信息',
  'location line',
  '定位线',
  'cad link',
  'dwg'
]

const AUXILIARY_IFC_TYPES = new Set([
  'ifcproject',
  'ifcsite',
  'ifcbuilding',
  'ifcbuildingstorey',
  'ifcspace',
  'ifcopeningelement',
  'ifcgrid',
  'ifcannotation',
  'ifcvirtualelement',
  'ifczone',
  'ifcspatialzone',
  'ifcprojectionElement'.toLowerCase(),
  'ifcfeatureelementsubtraction',
  'ifcelementassembly'
])

export const isAuxiliaryElement = (params: {
  category?: string | null
  builtInCategory?: string | null
  ifcType?: string | null
  speckleType?: string | null
  name?: string | null
}): boolean => {
  const bic = normalizeToken(params.builtInCategory)
  const cat = normalizeToken(params.category)
  const ifc = normalizeToken(params.ifcType)
  const st = normalizeToken(params.speckleType)
  const nm = normalizeToken(params.name)

  if (st.includes('ifcinstancegeometry')) return true
  if (ifc && AUXILIARY_IFC_TYPES.has(ifc)) return true
  if (bic && AUXILIARY_BUILTIN_CATEGORIES.has(bic)) return true

  // Exclude Revit tags & annotations by builtInCategory suffix
  if (
    bic &&
    (bic.endsWith('tags') || bic.endsWith('tag') || bic.includes('centerline'))
  ) {
    return true
  }

  for (const kw of AUXILIARY_CATEGORY_KEYWORDS) {
    if (cat === kw || (cat && kw.length >= 2 && cat.includes(kw))) {
      // Avoid filtering "空间桁架" or "管道管件" when matching short keywords
      if (kw === 'space' && cat.includes('truss')) continue
      if (kw === '空间' && cat.includes('桁架')) continue
      if (kw === 'room' && cat.includes('bathroom')) continue
      if (kw === 'area' && cat.includes('reinforcement')) continue
      if (kw === 'area' && cat.includes('load')) continue
      return true
    }
  }

  if (nm.includes('centerline') || nm.includes('中心线')) return true

  return false
}

export const detectDeclaredSystemClass = (params: {
  category?: string | null
  builtInCategory?: string | null
  ifcType?: string | null
  speckleType?: string | null
}): 'water' | 'hvac' | 'electrical' | 'other' | null => {
  const bic = normalizeToken(params.builtInCategory)
  const cat = normalizeToken(params.category)
  const ifc = normalizeToken(params.ifcType)
  const st = normalizeToken(params.speckleType)

  if (
    bic === 'ost_pipingsystem' ||
    cat === 'piping systems' ||
    cat === '管道系统' ||
    cat.includes('piping system') ||
    st.includes('pipingsystem')
  ) {
    return 'water'
  }
  if (
    bic === 'ost_ductsystem' ||
    cat === 'duct systems' ||
    cat === '风管系统' ||
    cat.includes('duct system') ||
    st.includes('ductsystem')
  ) {
    return 'hvac'
  }
  if (
    bic === 'ost_electricalcircuit' ||
    cat === 'electrical circuits' ||
    cat === '电气线路' ||
    cat === '电气系统'
  ) {
    return 'electrical'
  }
  if (
    ifc === 'ifcsystem' ||
    ifc === 'ifcdistributionsystem' ||
    ifc === 'ifcbuildingSystem'.toLowerCase()
  ) {
    return 'other'
  }
  return null
}

/* eslint-disable camelcase */
const BUILTIN_TO_DISCIPLINE: Record<string, DisciplineKey> = {
  // Architecture
  ost_walls: 'architecture',
  ost_stackedwalls: 'architecture',
  ost_cornices: 'architecture',
  ost_doors: 'architecture',
  ost_windows: 'architecture',
  ost_floors: 'architecture',
  ost_ceilings: 'architecture',
  ost_roofs: 'architecture',
  ost_roofsoffit: 'architecture',
  ost_stairs: 'architecture',
  ost_stairsruns: 'architecture',
  ost_stairslandings: 'architecture',
  ost_stairssupports: 'architecture',
  ost_stairsrailing: 'architecture',
  ost_railing: 'architecture',
  ost_railings: 'architecture',
  ost_railinghandrail: 'architecture',
  ost_railingtoprail: 'architecture',
  ost_ramps: 'architecture',
  ost_curtainwallpanels: 'architecture',
  ost_curtainwallmullions: 'architecture',
  ost_curtaingrids: 'architecture',
  ost_columns: 'architecture',
  ost_furniture: 'architecture',
  ost_furnituresystems: 'architecture',
  ost_casework: 'architecture',
  ost_specialityequipment: 'architecture',
  ost_specialtyequipment: 'architecture',
  ost_foodserviceequipment: 'architecture',
  ost_site: 'architecture',
  ost_topography: 'architecture',
  ost_toposolid: 'architecture',
  ost_hardscape: 'architecture',
  ost_parking: 'architecture',
  ost_planting: 'architecture',
  ost_entourage: 'architecture',
  ost_mass: 'architecture',
  ost_fascia: 'architecture',
  ost_gutter: 'architecture',
  ost_soffit: 'architecture',
  ost_parts: 'architecture',

  // Structure
  ost_structuralcolumns: 'structure',
  ost_structuralframing: 'structure',
  ost_structuralfoundation: 'structure',
  ost_structuraltruss: 'structure',
  ost_structuralframingsystem: 'structure',
  ost_structuralstiffener: 'structure',
  ost_structconnections: 'structure',
  ost_structconnectionwelds: 'structure',
  ost_edgeslab: 'structure',
  ost_rebar: 'structure',
  ost_arearein: 'structure',
  ost_pathrein: 'structure',
  ost_fabricareas: 'structure',
  ost_fabricreinforcement: 'structure',
  ost_coupler: 'structure',
  ost_structuralframingother: 'structure',
  ost_structconnectionanchors: 'structure',
  ost_structconnectionbolts: 'structure',
  ost_structconnectionplates: 'structure',

  // Water (plumbing + fire protection)
  ost_pipecurves: 'water',
  ost_flexpipecurves: 'water',
  ost_pipefitting: 'water',
  ost_pipeaccessory: 'water',
  ost_pipeinsulations: 'water',
  ost_placeHolderPipes: 'water',
  ost_placeholderpipes: 'water',
  ost_sprinklers: 'water',
  ost_plumbingfixtures: 'water',
  ost_plumbingequipment: 'water',
  ost_fabricationpipework: 'water',

  // HVAC
  ost_ductcurves: 'hvac',
  ost_flexductcurves: 'hvac',
  ost_ductfitting: 'hvac',
  ost_ductaccessory: 'hvac',
  ost_ductinsulations: 'hvac',
  ost_ductlinings: 'hvac',
  ost_placeholderducts: 'hvac',
  ost_ductterminal: 'hvac',
  ost_mechanicalequipment: 'hvac',
  ost_mechanicalcontrolDevices: 'hvac',
  ost_mechanicalcontroldevices: 'hvac',
  ost_fabricationductwork: 'hvac',

  // Electrical
  ost_cabletray: 'electrical',
  ost_cabletrayfitting: 'electrical',
  ost_conduit: 'electrical',
  ost_conduitfitting: 'electrical',
  ost_electricalequipment: 'electrical',
  ost_electricalfixtures: 'electrical',
  ost_lightingfixtures: 'electrical',
  ost_lightingdevices: 'electrical',
  ost_communicationdevices: 'electrical',
  ost_datadevices: 'electrical',
  ost_firealarmdevices: 'electrical',
  ost_nursecalldevices: 'electrical',
  ost_securitydevices: 'electrical',
  ost_telephonedevices: 'electrical',
  ost_wire: 'electrical',
  ost_fabricationcontainment: 'electrical',

  // Generic
  ost_genericmodel: 'generic',
  ost_fabricationhangers: 'generic'
}
/* eslint-enable camelcase */

const IFC_TYPE_TO_DISCIPLINE: Record<
  string,
  { discipline: DisciplineKey; zhLabel: string }
> = {
  // Architecture
  ifcwall: { discipline: 'architecture', zhLabel: '墙' },
  ifcwallstandardcase: { discipline: 'architecture', zhLabel: '墙' },
  ifcwallElementedcase: { discipline: 'architecture', zhLabel: '墙' },
  ifcdoor: { discipline: 'architecture', zhLabel: '门' },
  ifcdoorstandardcase: { discipline: 'architecture', zhLabel: '门' },
  ifcwindow: { discipline: 'architecture', zhLabel: '窗' },
  ifcwindowstandardcase: { discipline: 'architecture', zhLabel: '窗' },
  ifcslab: { discipline: 'architecture', zhLabel: '楼板' },
  ifcroof: { discipline: 'architecture', zhLabel: '屋顶' },
  ifccovering: { discipline: 'architecture', zhLabel: '天花板/饰面' },
  ifcstair: { discipline: 'architecture', zhLabel: '楼梯' },
  ifcstairflight: { discipline: 'architecture', zhLabel: '楼梯梯段' },
  ifcramp: { discipline: 'architecture', zhLabel: '坡道' },
  ifcrampflight: { discipline: 'architecture', zhLabel: '坡道' },
  ifcrailing: { discipline: 'architecture', zhLabel: '栏杆扶手' },
  ifccurtainwall: { discipline: 'architecture', zhLabel: '幕墙' },
  ifcplate: { discipline: 'architecture', zhLabel: '幕墙嵌板/板' },
  ifcmember: { discipline: 'architecture', zhLabel: '竖梃/构件' },
  ifcfurnishingelement: { discipline: 'architecture', zhLabel: '家具' },
  ifcfurniture: { discipline: 'architecture', zhLabel: '家具' },
  ifcsystemfurnitureelement: { discipline: 'architecture', zhLabel: '家具系统' },
  ifcshadingdevice: { discipline: 'architecture', zhLabel: '遮阳构件' },
  ifcchimney: { discipline: 'architecture', zhLabel: '烟囱' },
  ifctransportelement: { discipline: 'architecture', zhLabel: '电梯/输送设备' },

  // Structure
  ifcbeam: { discipline: 'structure', zhLabel: '结构框架(梁)' },
  ifcbeamstandardcase: { discipline: 'structure', zhLabel: '结构框架(梁)' },
  ifccolumn: { discipline: 'structure', zhLabel: '结构柱' },
  ifccolumnstandardcase: { discipline: 'structure', zhLabel: '结构柱' },
  ifcfooting: { discipline: 'structure', zhLabel: '结构基础' },
  ifcpile: { discipline: 'structure', zhLabel: '结构桩基' },
  ifcreinforcingbar: { discipline: 'structure', zhLabel: '结构钢筋' },
  ifcreinforcingmesh: { discipline: 'structure', zhLabel: '结构钢筋网' },
  ifctendon: { discipline: 'structure', zhLabel: '预应力筋' },
  ifcmechanicalfastener: { discipline: 'structure', zhLabel: '结构连接件' },
  ifcfastener: { discipline: 'structure', zhLabel: '紧固件' },

  // Water (plumbing + fire protection)
  ifcpipesegment: { discipline: 'water', zhLabel: '管道' },
  ifcpipefitting: { discipline: 'water', zhLabel: '管件' },
  ifcvalve: { discipline: 'water', zhLabel: '管道附件(阀门)' },
  ifcpump: { discipline: 'water', zhLabel: '水泵' },
  ifcfiresuppressionterminal: { discipline: 'water', zhLabel: '喷头/消防末端' },
  ifcsanitaryterminal: { discipline: 'water', zhLabel: '卫浴装置' },
  ifctank: { discipline: 'water', zhLabel: '水箱/储罐' },
  ifcinterceptor: { discipline: 'water', zhLabel: '隔油/截留池' },
  ifcflowmeter: { discipline: 'water', zhLabel: '流量计' },
  ifcstackterminal: { discipline: 'water', zhLabel: '通气帽/雨水斗' },
  ifcwasteterminal: { discipline: 'water', zhLabel: '地漏/排水末端' },

  // HVAC
  ifcductsegment: { discipline: 'hvac', zhLabel: '风管' },
  ifcductfitting: { discipline: 'hvac', zhLabel: '风管管件' },
  ifcductsilencer: { discipline: 'hvac', zhLabel: '风管附件(消声器)' },
  ifcdamper: { discipline: 'hvac', zhLabel: '风管附件(风阀)' },
  ifcairterminal: { discipline: 'hvac', zhLabel: '风口' },
  ifcairterminalbox: { discipline: 'hvac', zhLabel: '风口末端箱' },
  ifcfan: { discipline: 'hvac', zhLabel: '风机' },
  ifcchiller: { discipline: 'hvac', zhLabel: '冷水机组' },
  ifcboiler: { discipline: 'hvac', zhLabel: '锅炉' },
  ifccoil: { discipline: 'hvac', zhLabel: '盘管' },
  ifccoolingtower: { discipline: 'hvac', zhLabel: '冷却塔' },
  ifcheatexchanger: { discipline: 'hvac', zhLabel: '换热器' },
  ifcunitaryequipment: { discipline: 'hvac', zhLabel: '机械设备' },
  ifcairtoairheatrecovery: { discipline: 'hvac', zhLabel: '热回收装置' },
  ifchumidifier: { discipline: 'hvac', zhLabel: '加湿器' },
  ifccompressor: { discipline: 'hvac', zhLabel: '压缩机' },
  ifccondenser: { discipline: 'hvac', zhLabel: '冷凝器' },
  ifcevaporator: { discipline: 'hvac', zhLabel: '蒸发器' },
  ifcspaceheater: { discipline: 'hvac', zhLabel: '散热器/暖气片' },
  ifcfilter: { discipline: 'hvac', zhLabel: '过滤器' },

  // Electrical
  ifccablecarriersegment: { discipline: 'electrical', zhLabel: '电缆桥架/线管' },
  ifccablecarrierfitting: { discipline: 'electrical', zhLabel: '电缆桥架配件' },
  ifccablesegment: { discipline: 'electrical', zhLabel: '电缆/导线' },
  ifccablefitting: { discipline: 'electrical', zhLabel: '电缆配件' },
  ifcelectricdistributionboard: {
    discipline: 'electrical',
    zhLabel: '电气设备(配电箱)'
  },
  ifcelectricappliance: { discipline: 'electrical', zhLabel: '电气装置' },
  ifclightfixture: { discipline: 'electrical', zhLabel: '照明设备' },
  ifcoutlet: { discipline: 'electrical', zhLabel: '插座' },
  ifcswitchingdevice: { discipline: 'electrical', zhLabel: '开关装置' },
  ifcprotectivedevice: { discipline: 'electrical', zhLabel: '保护装置' },
  ifctransformer: { discipline: 'electrical', zhLabel: '变压器' },
  ifcelectricgenerator: { discipline: 'electrical', zhLabel: '发电机' },
  ifcelectricmotor: { discipline: 'electrical', zhLabel: '电动机' },
  ifccommunicationsappliance: { discipline: 'electrical', zhLabel: '通讯设备' },
  ifcalarm: { discipline: 'electrical', zhLabel: '报警装置' },
  ifcsensor: { discipline: 'electrical', zhLabel: '传感器' },
  ifccontroller: { discipline: 'electrical', zhLabel: '控制器' },
  ifcactuator: { discipline: 'electrical', zhLabel: '执行器' },
  ifcjunctionbox: { discipline: 'electrical', zhLabel: '接线盒' },

  // Generic
  ifcbuildingelementproxy: { discipline: 'generic', zhLabel: '常规模型' },
  ifcdistributionelement: { discipline: 'generic', zhLabel: '通用机电构件' },
  ifcflowsegment: { discipline: 'generic', zhLabel: '通用管段' },
  ifcflowfitting: { discipline: 'generic', zhLabel: '通用管件' },
  ifcflowcontroller: { discipline: 'generic', zhLabel: '通用流量控制件' },
  ifcflowterminal: { discipline: 'generic', zhLabel: '通用末端' }
}

export const getIfcCategoryDisplay = (ifcType: string): string => {
  const mapped = IFC_TYPE_TO_DISCIPLINE[normalizeToken(ifcType)]
  return mapped ? mapped.zhLabel : ifcType || '未分类'
}

export const isAuxiliaryIfcType = (ifcType: string): boolean => {
  const norm = normalizeToken(ifcType)
  return !!norm && AUXILIARY_IFC_TYPES.has(norm)
}

export const getIfcEntityDiscipline = (ifcType: string): DisciplineKey | null => {
  const mapped = IFC_TYPE_TO_DISCIPLINE[normalizeToken(ifcType)]
  return mapped ? mapped.discipline : null
}

export const classifyDiscipline = (params: {
  category?: string | null
  builtInCategory?: string | null
  ifcType?: string | null
  name?: string | null
  family?: string | null
}): DisciplineKey => {
  const bic = normalizeToken(params.builtInCategory)
  if (bic && BUILTIN_TO_DISCIPLINE[bic]) {
    return BUILTIN_TO_DISCIPLINE[bic]
  }

  const ifc = normalizeToken(params.ifcType)
  if (ifc && IFC_TYPE_TO_DISCIPLINE[ifc]) {
    return IFC_TYPE_TO_DISCIPLINE[ifc].discipline
  }

  const cat = normalizeToken(params.category)
  if (!cat) return 'generic'

  // Generic model explicit
  if (
    cat.includes('generic model') ||
    cat.includes('常规模型') ||
    cat.includes('buildingelementproxy')
  ) {
    return 'generic'
  }

  // Structure (check before architecture because "结构柱"/"结构板"/"结构墙" contain arch words)
  if (
    cat.includes('结构') ||
    cat.includes('structural') ||
    cat.includes('rebar') ||
    cat.includes('钢筋') ||
    cat.includes('基础') ||
    cat.includes('foundation') ||
    cat.includes('framing') ||
    cat.includes('truss') ||
    cat.includes('桁架')
  ) {
    return 'structure'
  }

  // Water (plumbing / fire protection)
  if (
    cat.includes('管道') ||
    cat.includes('管件') ||
    cat.includes('喷头') ||
    cat.includes('卫浴') ||
    cat.includes('给排水') ||
    cat.includes('消防') ||
    cat.includes('pipe') ||
    cat.includes('plumbing') ||
    cat.includes('sprinkler') ||
    cat.includes('sanitary')
  ) {
    // Distinguish duct fittings/accessories from pipe fittings
    if (!cat.includes('风管') && !cat.includes('duct')) {
      return 'water'
    }
  }

  // HVAC
  if (
    cat.includes('风管') ||
    cat.includes('风口') ||
    cat.includes('机械设备') ||
    cat.includes('暖通') ||
    cat.includes('空调') ||
    cat.includes('duct') ||
    cat.includes('air terminal') ||
    cat.includes('mechanical equipment') ||
    cat.includes('hvac')
  ) {
    return 'hvac'
  }

  // Electrical
  if (
    cat.includes('桥架') ||
    cat.includes('线管') ||
    cat.includes('电气') ||
    cat.includes('照明') ||
    cat.includes('导线') ||
    cat.includes('电缆') ||
    cat.includes('弱电') ||
    cat.includes('通讯') ||
    cat.includes('火警') ||
    cat.includes('火灾报警') ||
    cat.includes('安防') ||
    cat.includes('cable tray') ||
    cat.includes('conduit') ||
    cat.includes('electrical') ||
    cat.includes('lighting') ||
    cat.includes('fire alarm') ||
    cat.includes('data device') ||
    cat.includes('communication') ||
    cat.includes('security device')
  ) {
    return 'electrical'
  }

  // Architecture
  if (
    cat.includes('墙') ||
    cat.includes('门') ||
    cat.includes('窗') ||
    cat.includes('楼板') ||
    cat.includes('天花板') ||
    cat.includes('屋顶') ||
    cat.includes('楼梯') ||
    cat.includes('栏杆') ||
    cat.includes('扶手') ||
    cat.includes('坡道') ||
    cat.includes('幕墙') ||
    cat.includes('竖梃') ||
    cat.includes('嵌板') ||
    cat.includes('柱') ||
    cat.includes('家具') ||
    cat.includes('橱柜') ||
    cat.includes('专用设备') ||
    cat.includes('场地') ||
    cat.includes('地形') ||
    cat.includes('体量') ||
    cat.includes('wall') ||
    cat.includes('door') ||
    cat.includes('window') ||
    cat.includes('floor') ||
    cat.includes('ceiling') ||
    cat.includes('roof') ||
    cat.includes('stair') ||
    cat.includes('railing') ||
    cat.includes('ramp') ||
    cat.includes('curtain') ||
    cat.includes('mullion') ||
    cat.includes('column') ||
    cat.includes('furniture') ||
    cat.includes('casework') ||
    cat.includes('site') ||
    cat.includes('slab')
  ) {
    return 'architecture'
  }

  return 'generic'
}

export const isFireProtectionElement = (params: {
  category?: string | null
  builtInCategory?: string | null
  ifcType?: string | null
  family?: string | null
  type?: string | null
  systemName?: string | null
}): boolean => {
  const bic = normalizeToken(params.builtInCategory)
  const ifc = normalizeToken(params.ifcType)
  const cat = normalizeToken(params.category)
  if (
    bic === 'ost_sprinklers' ||
    ifc === 'ifcfiresuppressionterminal' ||
    cat.includes('喷头') ||
    cat.includes('sprinkler') ||
    cat.includes('消防')
  ) {
    return true
  }
  const combined = normalizeToken(
    `${params.family || ''} ${params.type || ''} ${params.systemName || ''}`
  )
  return (
    combined.includes('sprinkler') ||
    combined.includes('喷头') ||
    combined.includes('消火栓') ||
    combined.includes('hydrant')
  )
}

/**
 * 2.2 check target: 管道/管件/风管/风管管件/喷头
 */
export const isMepNetworkElement = (params: {
  category?: string | null
  builtInCategory?: string | null
  ifcType?: string | null
}): boolean => {
  const bic = normalizeToken(params.builtInCategory)
  const ifc = normalizeToken(params.ifcType)
  const cat = normalizeToken(params.category)

  if (
    [
      'ost_pipecurves',
      'ost_flexpipecurves',
      'ost_pipefitting',
      'ost_pipeaccessory',
      'ost_placeholderpipes',
      'ost_sprinklers',
      'ost_ductcurves',
      'ost_flexductcurves',
      'ost_ductfitting',
      'ost_ductaccessory',
      'ost_placeholderducts',
      'ost_ductterminal',
      'ost_fabricationpipework',
      'ost_fabricationductwork'
    ].includes(bic)
  ) {
    return true
  }

  if (
    [
      'ifcpipesegment',
      'ifcpipefitting',
      'ifcvalve',
      'ifcfiresuppressionterminal',
      'ifcductsegment',
      'ifcductfitting',
      'ifcdamper',
      'ifcductsilencer',
      'ifcairterminal'
    ].includes(ifc)
  ) {
    return true
  }

  return (
    cat === '管道' ||
    cat === '管件' ||
    cat === '软管' ||
    cat === '管道附件' ||
    cat === '喷头' ||
    cat === '风管' ||
    cat === '软风管' ||
    cat === '风管管件' ||
    cat === '风管附件' ||
    cat === '风口' ||
    cat === 'pipes' ||
    cat === 'pipe fittings' ||
    cat === 'pipe accessories' ||
    cat === 'flex pipes' ||
    cat === 'sprinklers' ||
    cat === 'ducts' ||
    cat === 'duct fittings' ||
    cat === 'duct accessories' ||
    cat === 'flex ducts' ||
    cat === 'air terminals'
  )
}

/**
 * 2.1 info-only core dimension target: 管道 / 风管 / 桥架 / 线管
 */
export const isCoreDimensionTarget = (params: {
  category?: string | null
  builtInCategory?: string | null
  ifcType?: string | null
}): boolean => {
  const bic = normalizeToken(params.builtInCategory)
  const ifc = normalizeToken(params.ifcType)
  const cat = normalizeToken(params.category)

  if (
    [
      'ost_pipecurves',
      'ost_flexpipecurves',
      'ost_placeholderpipes',
      'ost_ductcurves',
      'ost_flexductcurves',
      'ost_placeholderducts',
      'ost_cabletray',
      'ost_conduit',
      'ost_fabricationpipework',
      'ost_fabricationductwork'
    ].includes(bic)
  ) {
    return true
  }

  if (['ifcpipesegment', 'ifcductsegment', 'ifccablecarriersegment'].includes(ifc)) {
    return true
  }

  return (
    cat === '管道' ||
    cat === '软管' ||
    cat === '风管' ||
    cat === '软风管' ||
    cat === '电缆桥架' ||
    cat === '桥架' ||
    cat === '线管' ||
    cat === 'pipes' ||
    cat === 'flex pipes' ||
    cat === 'ducts' ||
    cat === 'flex ducts' ||
    cat === 'cable trays' ||
    cat === 'conduits'
  )
}

export const classifyShapeKind = (params: {
  discipline: DisciplineKey
  category?: string | null
  builtInCategory?: string | null
  ifcType?: string | null
  hasLineLocation?: boolean
}): ElementShapeKind => {
  if (isCoreDimensionTarget(params)) {
    return 'linear_mep'
  }
  if (
    params.discipline === 'water' ||
    params.discipline === 'hvac' ||
    params.discipline === 'electrical'
  ) {
    return 'point_mep'
  }
  return 'arch_struct'
}

export const parseDeclaredDiscipline = (
  input: string | null | undefined
): DeclaredDiscipline => {
  const val = normalizeToken(input)
  if (!val || val === 'auto' || val === '自动识别') return 'auto'
  if (
    val === 'integrated' ||
    val === 'combined' ||
    val === '综合合模' ||
    val === '合模'
  ) {
    return 'integrated'
  }
  if (val === 'architecture' || val === 'arch' || val === '建筑') return 'architecture'
  if (val === 'structure' || val === 'struct' || val === '结构') return 'structure'
  if (
    val === 'water' ||
    val === 'plumbing' ||
    val === 'mep_water' ||
    val === '水系统' ||
    val === '给排水' ||
    val === '消防'
  ) {
    return 'water'
  }
  if (val === 'hvac' || val === '暖通') return 'hvac'
  if (val === 'electrical' || val === 'elec' || val === '电气') return 'electrical'
  if (val === 'generic' || val === '未归类' || val === '常规模型') return 'generic'
  return 'auto'
}

export const isWaterElementForConflict = (params: {
  category?: string | null
  builtInCategory?: string | null
  ifcType?: string | null
}): boolean => {
  const bic = normalizeToken(params.builtInCategory)
  const ifc = normalizeToken(params.ifcType)
  const cat = normalizeToken(params.category)
  return (
    [
      'ost_pipecurves',
      'ost_flexpipecurves',
      'ost_pipefitting',
      'ost_pipeaccessory',
      'ost_placeholderpipes',
      'ost_sprinklers'
    ].includes(bic) ||
    [
      'ifcpipesegment',
      'ifcpipefitting',
      'ifcvalve',
      'ifcfiresuppressionterminal'
    ].includes(ifc) ||
    cat === '管道' ||
    cat === '管件' ||
    cat === '管道附件' ||
    cat === '喷头' ||
    cat === 'pipes' ||
    cat === 'pipe fittings'
  )
}

export const isDuctElementForConflict = (params: {
  category?: string | null
  builtInCategory?: string | null
  ifcType?: string | null
}): boolean => {
  const bic = normalizeToken(params.builtInCategory)
  const ifc = normalizeToken(params.ifcType)
  const cat = normalizeToken(params.category)
  return (
    [
      'ost_ductcurves',
      'ost_flexductcurves',
      'ost_ductfitting',
      'ost_ductaccessory',
      'ost_placeholderducts',
      'ost_ductterminal'
    ].includes(bic) ||
    [
      'ifcductsegment',
      'ifcductfitting',
      'ifcdamper',
      'ifcductsilencer',
      'ifcairterminal'
    ].includes(ifc) ||
    cat === '风管' ||
    cat === '风管管件' ||
    cat === '风管附件' ||
    cat === '风口' ||
    cat === 'ducts' ||
    cat === 'duct fittings'
  )
}
