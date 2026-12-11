/* eslint-disable camelcase */
import fs from 'node:fs'
import { expect } from 'chai'
import { extractModelData } from '@/modules/model-validation/services/extractor'
import { runModelValidation } from '@/modules/model-validation/services/validator'
import {
  buildDataConsistencyCsv,
  buildSpatialRelationCsv
} from '@/modules/model-validation/services/csvBuilder'
import { buildValidationReportDocx } from '@/modules/model-validation/services/docxBuilder'
import { readZipEntries } from '@/modules/model-validation/services/zipUtil'
import type { RawSpeckleObject } from '@/modules/model-validation/services/geometry'

const makeBoxMesh = (
  id: string,
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
  units = 'm',
  appId?: string
): RawSpeckleObject => ({
  id,
  applicationId: appId || `${id}-app`,
  speckle_type: 'Objects.Geometry.Mesh',
  units,
  vertices: [
    minX,
    minY,
    minZ,
    maxX,
    minY,
    minZ,
    maxX,
    maxY,
    minZ,
    minX,
    maxY,
    minZ,
    minX,
    minY,
    maxZ,
    maxX,
    minY,
    maxZ,
    maxX,
    maxY,
    maxZ,
    minX,
    maxY,
    maxZ
  ],
  faces: [0, 0, 1, 2, 0, 0, 2, 3, 0, 4, 5, 6, 0, 4, 6, 7]
})

const makeRevitObj = (overrides: {
  id: string
  elementId?: string
  uniqueId?: string
  category?: string
  builtInCategory?: string
  family?: string
  type?: string
  level?: string
  systemName?: string
  systemClassification?: string
  materialName?: string | null
  size?: string
  meshId?: string
  location?: RawSpeckleObject
  connectors?: RawSpeckleObject[]
}): RawSpeckleObject => {
  const instParams: Record<string, unknown> = {}
  if (overrides.systemName !== undefined) {
    instParams['系统名称'] = {
      name: '系统名称',
      value: overrides.systemName,
      internalDefinitionName: 'RBS_SYSTEM_NAME_PARAM'
    }
  }
  if (overrides.systemClassification !== undefined) {
    instParams['系统分类'] = {
      name: '系统分类',
      value: overrides.systemClassification,
      internalDefinitionName: 'RBS_SYSTEM_CLASSIFICATION_PARAM'
    }
  }
  if (overrides.size !== undefined) {
    instParams['尺寸'] = {
      name: '尺寸',
      value: overrides.size,
      internalDefinitionName: 'RBS_CALCULATED_SIZE'
    }
  }

  const matQty: Record<string, unknown> = {}
  if (overrides.materialName !== undefined && overrides.materialName !== null) {
    matQty[overrides.materialName] = { materialName: overrides.materialName }
  }

  return {
    id: overrides.id,
    speckle_type: 'Objects.Data.DataObject:Objects.Data.RevitObject',
    applicationId: overrides.uniqueId ?? `uid-${overrides.id}`,
    name: `${overrides.category ?? '墙'} - ${overrides.type ?? 'T1'}`,
    category: overrides.category ?? '墙',
    family: overrides.family ?? '基本墙',
    type: overrides.type ?? 'Wall_200',
    level: overrides.level ?? '1F',
    units: 'm',
    location: overrides.location,
    displayValue: overrides.meshId
      ? [{ speckle_type: 'reference', referencedId: overrides.meshId }]
      : [],
    properties: {
      elementId: overrides.elementId ?? overrides.id,
      builtInCategory: overrides.builtInCategory ?? 'OST_Walls',
      'Material Quantities': matQty,
      Parameters: {
        'Instance Parameters': {
          机械: instParams
        }
      },
      ...(overrides.connectors ? { connectors: overrides.connectors } : {})
    }
  }
}

describe('model-validation engine @model-validation', () => {
  it('detects all 8 check categories while honoring anti-false-positive rules (Revit v3 + HK1980)', () => {
    const baseX = 835000 // HK1980 large coordinate test
    const baseY = 820000

    const m1 = makeBoxMesh('m1', baseX, baseY, 0, baseX + 5, baseY + 0.2, 3)
    const m2 = makeBoxMesh('m2', baseX + 10, baseY, 0, baseX + 15, baseY + 0.2, 3)
    const mDupPipe1 = makeBoxMesh(
      'm-pipe1',
      baseX + 2,
      baseY + 2,
      2,
      baseX + 6,
      baseY + 2.1,
      2.1
    )
    const mDupPipe2 = makeBoxMesh(
      'm-pipe2',
      baseX + 2.001,
      baseY + 2,
      2,
      baseX + 6.001,
      baseY + 2.1,
      2.1
    )
    const mPoint1 = makeBoxMesh(
      'm-fit1',
      baseX + 8,
      baseY + 2,
      2,
      baseX + 8.2,
      baseY + 2.2,
      2.2
    )
    const mPoint2 = makeBoxMesh(
      'm-fit2',
      baseX + 8.002,
      baseY + 2,
      2,
      baseX + 8.202,
      baseY + 2.2,
      2.2
    )
    const mOutlier = makeBoxMesh(
      'm-out',
      baseX + 1200,
      baseY,
      0,
      baseX + 1202,
      baseY + 1,
      3
    )
    const mDuct2F = makeBoxMesh(
      'm-duct2f',
      baseX + 1,
      baseY + 1,
      6,
      baseX + 4,
      baseY + 1.5,
      6.4
    )
    const mDuct4F = makeBoxMesh(
      'm-duct4f',
      baseX + 1,
      baseY + 1,
      12,
      baseX + 4,
      baseY + 1.5,
      12.4
    )
    const mWall3F = makeBoxMesh(
      'm-wall3f',
      baseX + 1,
      baseY + 1,
      9,
      baseX + 4,
      baseY + 1.2,
      12
    )
    const mZeroLine: RawSpeckleObject = {
      id: 'm-zline',
      speckle_type: 'Objects.Geometry.Line',
      units: 'm',
      start: { x: baseX + 3, y: baseY + 3, z: 1, units: 'm' },
      end: { x: baseX + 3, y: baseY + 3, z: 1, units: 'm' }
    }

    const elements: RawSpeckleObject[] = [
      // Auxiliary element that MUST be excluded
      makeRevitObj({
        id: 'aux-centerline',
        category: '管道中心线',
        builtInCategory: 'OST_PipeCurvesCenterLine',
        meshId: 'm1'
      }),
      // Declared empty system (0 members)
      {
        id: 'sys-empty',
        speckle_type: 'Objects.Data.DataObject:Objects.Data.RevitObject',
        applicationId: 'uid-sys-empty',
        name: 'EMPTY_CW',
        category: '管道系统',
        properties: { elementId: '999001', builtInCategory: 'OST_PipingSystem' }
      },
      // 1. Valid wall on 1F (with unused material NOT referenced here)
      makeRevitObj({
        id: 'w1',
        elementId: '1001',
        category: '墙',
        builtInCategory: 'OST_Walls',
        family: '基本墙',
        type: 'Standard', // MUST NOT be flagged as invalid placeholder
        level: '1F',
        materialName: '混凝土*非法', // illegal '*' -> 2.4 error
        meshId: 'm1'
      }),
      // 2. Placeholder level 'Default' + duplicate elementId '1001' + long family name >128
      makeRevitObj({
        id: 'w2',
        elementId: '1001',
        category: '墙',
        builtInCategory: 'OST_Walls',
        family: 'F'.repeat(135),
        type: 'Wall_200',
        level: 'Default',
        materialName: null, // empty material -> info only, NOT error
        meshId: 'm2'
      }),
      // 3. Linear duplicate pipes (<= 5mm), one without system (2.2 error), plus topology test
      makeRevitObj({
        id: 'p1',
        elementId: '2001',
        category: '管道',
        builtInCategory: 'OST_PipeCurves',
        family: '管道类型',
        type: 'PL_CWP',
        level: '1F',
        systemName: 'CWP 1',
        size: 'DN100',
        meshId: 'm-pipe1',
        location: {
          speckle_type: 'Objects.Geometry.Line',
          units: 'm',
          start: { x: baseX + 2, y: baseY + 2, z: 2, units: 'm' },
          end: { x: baseX + 6, y: baseY + 2, z: 2, units: 'm' }
        },
        connectors: [
          {
            isConnected: false,
            origin: { x: baseX + 2, y: baseY + 2, z: 2, units: 'm' }
          },
          {
            isConnected: false,
            origin: { x: baseX + 6, y: baseY + 2, z: 2, units: 'm' }
          }
        ]
      }),
      makeRevitObj({
        id: 'p2',
        elementId: '2002',
        category: '管道',
        builtInCategory: 'OST_PipeCurves',
        family: '管道类型',
        type: 'PL_CWP',
        level: '1F',
        systemName: '', // missing system -> 2.2 error
        size: 'DN100',
        meshId: 'm-pipe2',
        location: {
          speckle_type: 'Objects.Geometry.Line',
          units: 'm',
          start: { x: baseX + 2.001, y: baseY + 2, z: 2, units: 'm' },
          end: { x: baseX + 6.001, y: baseY + 2, z: 2, units: 'm' }
        },
        connectors: [
          {
            isConnected: false,
            origin: { x: baseX + 2.001, y: baseY + 2, z: 2, units: 'm' }
          }
        ]
      }),
      // 4. Point MEP duplicates (<= 5mm) + hard conflict (pipe fitting in duct system) + slash warning
      makeRevitObj({
        id: 'f1',
        elementId: '2003',
        category: '管件',
        builtInCategory: 'OST_PipeFitting',
        family: 'Elbow',
        type: 'Standard',
        level: '2F',
        systemName: '送风/SA1',
        systemClassification: 'Supply Air',
        meshId: 'm-fit1',
        location: {
          speckle_type: 'Objects.Geometry.Point',
          units: 'm',
          x: baseX + 8.1,
          y: baseY + 2.1,
          z: 2.1
        },
        connectors: [
          // Truly isolated (> 10mm from other MEP)
          {
            isConnected: false,
            origin: { x: baseX + 8.1, y: baseY + 2.1, z: 2.1, units: 'm' }
          }
        ]
      }),
      makeRevitObj({
        id: 'f2',
        elementId: '2004',
        category: '管件',
        builtInCategory: 'OST_PipeFitting',
        family: 'Elbow',
        type: 'Standard',
        level: '2F',
        systemName: 'cwp 1', // case-only near-duplicate of 'CWP 1' -> 2.4 warning
        meshId: 'm-fit2',
        location: {
          speckle_type: 'Objects.Geometry.Point',
          units: 'm',
          x: baseX + 8.102,
          y: baseY + 2.1,
          z: 2.1
        }
      }),
      // 5. HVAC on 2F & 4F (3F has wall only -> HVAC 3F fault!) + wall on 2F so arch is continuous 1F-3F
      makeRevitObj({
        id: 'w2f',
        elementId: '3000',
        category: '墙',
        builtInCategory: 'OST_Walls',
        family: '基本墙',
        type: 'Wall_200',
        level: '2F',
        meshId: 'm-duct2f'
      }),
      makeRevitObj({
        id: 'd2f',
        elementId: '3001',
        category: '风管',
        builtInCategory: 'OST_DuctCurves',
        family: '矩形风管',
        type: 'SA_Duct',
        level: '2F',
        systemName: 'SA-1',
        size: '500x300',
        meshId: 'm-duct2f'
      }),
      makeRevitObj({
        id: 'w3f',
        elementId: '3002',
        category: '墙',
        builtInCategory: 'OST_Walls',
        family: '基本墙',
        type: 'Wall_200',
        level: '3F',
        meshId: 'm-wall3f'
      }),
      makeRevitObj({
        id: 'd4f',
        elementId: '3003',
        category: '风管',
        builtInCategory: 'OST_DuctCurves',
        family: '矩形风管',
        type: 'SA_Duct',
        level: '4F',
        systemName: 'SA-1',
        size: '500x300',
        meshId: 'm-duct4f'
      }),
      // 6. Zero-length linear beam + 1.2km outlier + generic model
      makeRevitObj({
        id: 'zbeam',
        elementId: '4001',
        category: '结构框架',
        builtInCategory: 'OST_StructuralFraming',
        family: 'Concrete Beam',
        type: '500x800',
        level: '1F',
        meshId: 'm-zline',
        location: mZeroLine
      }),
      makeRevitObj({
        id: 'outlier',
        elementId: '5001',
        category: '常规模型',
        builtInCategory: 'OST_GenericModel',
        family: 'GenericBox',
        type: 'TypeA',
        level: '1F',
        meshId: 'm-out'
      })
    ]

    const rootObject: RawSpeckleObject = {
      id: 'root-1',
      speckle_type: 'Speckle.Core.Models.Collections.Collection',
      units: 'm',
      // Unused document material with illegal chars MUST NOT trigger 2.4!
      renderMaterialProxies: [
        {
          value: { name: 'UNUSED*DOC?MAT' },
          objects: ['non-existent-app-id']
        }
      ],
      levelProxies: [
        { value: { name: '1F', elevation: 0, units: 'm' } },
        { value: { name: '2F', elevation: 4, units: 'm' } },
        { value: { name: '3F', elevation: 8, units: 'm' } },
        { value: { name: '4F', elevation: 12, units: 'm' } }
      ],
      elements: elements.map((e) => ({ speckle_type: 'reference', referencedId: e.id }))
    }

    const allObjects: RawSpeckleObject[] = [
      rootObject,
      ...elements,
      m1,
      m2,
      mDupPipe1,
      mDupPipe2,
      mPoint1,
      mPoint2,
      mOutlier,
      mDuct2F,
      mDuct4F,
      mWall3F,
      mZeroLine
    ]

    const extracted = extractModelData({ rootObject, allObjects })
    expect(extracted.excludedAuxiliaryCount).to.equal(1)
    expect(extracted.elements.length).to.equal(12)
    expect(extracted.declaredSystems.length).to.equal(1)
    expect(extracted.hasConnectorData).to.equal(true)

    const result = runModelValidation(extracted, {
      reportNo: 'MV-TEST-001',
      modelName: '综合测试模型.rvt',
      fileFormat: '.rvt',
      fileSizeBytes: 12 * 1024 * 1024,
      declaredDiscipline: 'integrated',
      sourceCounts: {
        architecture: 4,
        structure: 1,
        water: 4,
        hvac: 2,
        electrical: 0,
        generic: 1
      }
    })

    const { summary, dataIssues, spatialIssues } = result

    // 1.3 reconciliation exact match
    expect(summary.reconciliation.totalDiff).to.equal(0)
    expect(summary.reconciliation.totalResult).to.equal('通过')

    // 2.1 checks
    expect(summary.dataSummary.rows['2.1.id'].issueCount).to.equal(2) // duplicate 1001 on w1 & w2
    expect(summary.dataSummary.rows['2.1.level'].issueCount).to.equal(1) // 'Default'
    expect(summary.dataSummary.rows['2.1.categoryFamilyType'].issueCount).to.equal(0) // 'Standard' NOT flagged!

    // 2.2 checks
    expect(summary.dataSummary.rows['2.2.missingSystem'].issueCount).to.equal(1) // p2
    expect(summary.dataSummary.rows['2.2.emptySystem'].issueCount).to.equal(1) // EMPTY_CW
    expect(summary.dataSummary.rows['2.2.classConflict'].issueCount).to.equal(1) // pipe fitting f1 in Supply Air

    // 2.3 integrated model -> no cross-discipline errors, only 1 generic warning
    expect(dataIssues.filter((i) => i.issueType === '跨专业混入').length).to.equal(0)
    expect(dataIssues.filter((i) => i.issueType === '未归类/常规模型').length).to.equal(
      1
    )

    // 2.4 naming: illegal '*' on referenced material, >128 family, slash + case warning; UNUSED*DOC?MAT ignored!
    expect(summary.dataSummary.rows['2.4.illegal'].issueCount).to.equal(1)
    expect(summary.dataSummary.rows['2.4.tooLong'].issueCount).to.equal(1)
    expect(summary.dataSummary.rows['2.4.warning'].issueCount).to.equal(2)
    expect(dataIssues.some((i) => i.currentValue.includes('UNUSED*DOC?MAT'))).to.equal(
      false
    )

    // 3.1 duplicates
    expect(summary.spatialSummary.rows['3.1.linear'].groupOrIssueCount).to.equal('1 组')
    expect(summary.spatialSummary.rows['3.1.point'].groupOrIssueCount).to.equal('1 组')

    // 3.2 storey matrix: 3F HVAC fault
    expect(summary.storeyMatrix.faultCount).to.equal(1)
    const row3F = summary.storeyMatrix.rows.find((r) => r.level === '3F')
    expect(row3F?.faultDisciplines).to.deep.equal(['hvac'])

    // 3.3 geometry + outlier (HK1980 base coords NOT flagged, 1.2km outlier IS flagged!) + topology
    expect(summary.spatialSummary.rows['3.3.degenerate'].groupOrIssueCount).to.equal(
      '1'
    )
    expect(summary.spatialSummary.rows['3.3.outlier'].groupOrIssueCount).to.equal('1')
    expect(summary.spatialSummary.topologyEnabled).to.equal(true)
    expect(spatialIssues.some((i) => i.issueType === '空间已贴合但逻辑未连')).to.equal(
      true
    )

    // Verify DOCX generation preserves template and removes all placeholders
    const docxBuf = buildValidationReportDocx(summary)
    expect(docxBuf.length).to.be.greaterThan(10000)
    const entries = readZipEntries(docxBuf)
    const docXml = entries.get('word/document.xml')!.data.toString('utf8')
    expect(docXml).to.include('MV-TEST-001')
    expect(docXml).to.include('综合测试模型.rvt')
    expect(docXml).to.include('0（断层）')
    expect(docXml).to.not.include('【填写】')
    expect(docXml).to.not.include('【示例】')

    // Verify UTF-8 BOM CSV generation
    const csv1 = buildDataConsistencyCsv(dataIssues)
    const csv2 = buildSpatialRelationCsv(spatialIssues)
    expect(csv1[0]).to.equal(0xef)
    expect(csv1[1]).to.equal(0xbb)
    expect(csv1[2]).to.equal(0xbf)
    expect(csv1.toString('utf8')).to.include('序号,校验子项,判定级别,问题类型,专业领域')
    expect(csv2.toString('utf8')).to.include(
      'ElementId/ID组,UniqueId,坐标X,坐标Y,坐标Z'
    )
  })

  it('extracts and validates IFC models (speckleifc schema + InstanceProxy + IfcBuildingStorey)', () => {
    const sharedMesh = makeBoxMesh(
      'ifc-mesh-1',
      0,
      0,
      0,
      1,
      0.2,
      3,
      'm',
      'mesh-def-app-1'
    )
    const instanceProxy: RawSpeckleObject = {
      id: 'inst-1',
      applicationId: 'inst-app-1',
      speckle_type: 'Speckle.Core.Models.Instances.InstanceProxy',
      units: 'm',
      definitionId: 'def-1',
      transform: [1, 0, 0, 10, 0, 1, 0, 20, 0, 0, 1, 0, 0, 0, 0, 1]
    }
    const ifcWall: RawSpeckleObject = {
      id: 'ifc-wall-1',
      applicationId: '2O2Fr$t4X7Zf8NOew3FLOH',
      speckle_type: 'Objects.Data.DataObject',
      ifcType: 'IfcWall',
      name: 'Basic Wall:Exterior 200mm:100234',
      displayValue: [{ speckle_type: 'reference', referencedId: 'inst-1' }],
      properties: {
        'Building Storey': '1F',
        Attributes: {
          GlobalId: '2O2Fr$t4X7Zf8NOew3FLOH',
          Tag: '100234',
          ObjectType: 'Basic Wall:Exterior 200mm'
        },
        'Property Sets': {},
        'Element Type Attributes': { Name: 'Exterior 200mm' }
      }
    }
    const ifcPipe: RawSpeckleObject = {
      id: 'ifc-pipe-1',
      applicationId: '3P3Gr$t4X7Zf8NOew3FL99',
      speckle_type: 'Objects.Data.DataObject',
      ifcType: 'IfcPipeSegment',
      name: 'Pipe:DN150:200567',
      displayValue: [
        {
          speckle_type: 'reference',
          referencedId: 'ifc-pipe-mesh'
        }
      ],
      properties: {
        Attributes: {
          GlobalId: '3P3Gr$t4X7Zf8NOew3FL99',
          Tag: '200567',
          ObjectType: 'PL_Pipe:DN150'
        },
        'Property Sets': {
          Pset_System: { 'System Name': 'Domestic Cold Water' }
        },
        Quantities: {
          Qto_PipeSegmentBaseQuantities: {
            NominalDiameter: { name: 'NominalDiameter', value: 150, units: 'mm' }
          }
        }
      }
    }
    const ifcPipeMesh = makeBoxMesh('ifc-pipe-mesh', 10, 20, 2, 15, 20.15, 2.15, 'm')
    const storey: RawSpeckleObject = {
      id: 'ifc-storey-1',
      speckle_type: 'Speckle.Core.Models.Collections.Collection',
      ifcType: 'IfcBuildingStorey',
      name: '1F',
      elements: [
        { speckle_type: 'reference', referencedId: 'ifc-wall-1' },
        { speckle_type: 'reference', referencedId: 'ifc-pipe-1' }
      ]
    }
    const hiddenContainer: RawSpeckleObject = {
      id: 'ifc-hidden',
      speckle_type: 'Objects.Other.IfcInstanceGeometry',
      elements: [{ speckle_type: 'reference', referencedId: 'ifc-mesh-1' }]
    }
    const rootObject: RawSpeckleObject = {
      id: 'ifc-root',
      speckle_type: 'Speckle.Core.Models.Collections.Collection',
      ifcType: 'IfcProject',
      units: 'm',
      instanceDefinitionProxies: [
        {
          applicationId: 'def-1',
          objects: ['mesh-def-app-1']
        }
      ],
      renderMaterialProxies: [
        {
          value: { name: 'IFC Concrete' },
          objects: ['mesh-def-app-1']
        }
      ],
      elements: [
        { speckle_type: 'reference', referencedId: 'ifc-storey-1' },
        { speckle_type: 'reference', referencedId: 'ifc-hidden' }
      ]
    }

    const extracted = extractModelData({
      rootObject,
      allObjects: [
        rootObject,
        storey,
        hiddenContainer,
        ifcWall,
        ifcPipe,
        instanceProxy,
        sharedMesh,
        ifcPipeMesh
      ]
    })

    expect(extracted.sourceFormat).to.equal('ifc')
    expect(extracted.elements.length).to.equal(2)

    const wallEl = extracted.elements.find((e) => e.ifcType === 'IfcWall')!
    expect(wallEl.discipline).to.equal('architecture')
    expect(wallEl.level).to.equal('1F')
    expect(wallEl.materials).to.include('IFC Concrete')
    // Transformed by InstanceProxy (+10, +20, 0)
    expect(wallEl.bbox?.minX).to.be.closeTo(10, 1e-4)
    expect(wallEl.bbox?.minY).to.be.closeTo(20, 1e-4)

    const pipeEl = extracted.elements.find((e) => e.ifcType === 'IfcPipeSegment')!
    expect(pipeEl.discipline).to.equal('water')
    expect(pipeEl.level).to.equal('1F') // inherited from IfcBuildingStorey!
    expect(pipeEl.systemName).to.equal('Domestic Cold Water')
    expect(pipeEl.hasCoreDimension).to.equal(true)

    const result = runModelValidation(extracted, {
      reportNo: 'MV-IFC-001',
      modelName: 'test.ifc',
      declaredDiscipline: 'integrated'
    })
    expect(result.summary.metadata.totalElements).to.equal(2)
    expect(result.summary.dataSummary.rows['2.1.level'].issueCount).to.equal(0)
    expect(result.summary.dataSummary.rows['2.2.missingSystem'].issueCount).to.equal(0)
    expect(result.summary.spatialSummary.topologyEnabled).to.equal(false)
    expect(
      result.summary.spatialSummary.rows['3.3.topoIsolated'].groupOrIssueCount
    ).to.equal('未启用')
  })

  it('validates real downloaded Revit v3 model JSON end-to-end when available locally', function () {
    const samplePath =
      '/Users/yujian/work/hc-bim/downloaded_models/删除CAD_已分离/删除CAD_已分离_db_objects.json'
    if (!fs.existsSync(samplePath)) {
      this.skip()
      return
    }

    const dbObjects = JSON.parse(
      fs.readFileSync(samplePath, 'utf8')
    ) as RawSpeckleObject[]
    const rootObject = dbObjects[0]
    const extracted = extractModelData({ rootObject, allObjects: dbObjects })

    expect(extracted.sourceFormat).to.equal('revit')
    expect(extracted.elements.length).to.be.greaterThan(500)

    const result = runModelValidation(extracted, {
      reportNo: 'MV-REAL-001',
      modelName: '删除CAD_已分离.rvt',
      fileFormat: '.rvt',
      declaredDiscipline: 'auto'
    })

    expect(result.summary.metadata.totalElements).to.equal(extracted.elements.length)
    expect(result.summary.overview.rows.length).to.equal(8)

    const docxBuf = buildValidationReportDocx(result.summary)
    const entries = readZipEntries(docxBuf)
    const docXml = entries.get('word/document.xml')!.data.toString('utf8')
    expect(docXml).to.include('删除CAD_已分离.rvt')
    expect(docXml).to.not.include('【填写】')
    expect(docXml).to.not.include('【示例】')
  })
})
