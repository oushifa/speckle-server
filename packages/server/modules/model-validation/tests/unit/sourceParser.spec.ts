/* eslint-disable camelcase */
import { expect } from 'chai'
import {
  aggregateRvtCategoryCountsToSourceCounts,
  parseIfcTextToSourceCounts
} from '@/modules/model-validation/services/sourceParser'
import {
  RVT_CATEGORY_META,
  parseCategoryCounts
} from '@/modules/rvt-conversion/services/categoryCounts'
import { runModelValidation } from '@/modules/model-validation/services/validator'
import type { ExtractedModelData } from '@/modules/model-validation/services/types'

describe('model-validation sourceParser @model-validation', () => {
  it('contains all 91 Revit category mappings', () => {
    expect(Object.keys(RVT_CATEGORY_META).length).to.equal(91)
  })

  it('aggregates Revit categoryCounts by discipline and excludes auxiliary spaces', () => {
    const result = aggregateRvtCategoryCountsToSourceCounts({
      OST_Walls: 10,
      OST_StackedWalls: 2,
      OST_StructuralColumns: 5,
      OST_EdgeSlab: 1,
      OST_PipeCurves: 8,
      OST_DuctCurves: 6,
      OST_CableTray: 4,
      OST_FabricationContainment: 3,
      OST_GenericModel: 2,
      OST_Rooms: 7,
      OST_Areas: 3,
      OST_MEPSpaces: 1
    })

    expect(result.sourceCounts).to.deep.equal({
      architecture: 12,
      structure: 6,
      water: 8,
      hvac: 6,
      electrical: 7,
      generic: 2
    })
    expect(result.totalPhysicalCount).to.equal(41)
    expect(result.excludedAuxiliaryCount).to.equal(11)
    // Raw snapshot remains intact
    expect(result.categoryCounts.OST_Rooms).to.equal(7)
    expect(result.categoryCounts.OST_Walls).to.equal(10)
  })

  it('distinguishes empty {} snapshot from missing sourceCounts in 1.3 reconciliation', () => {
    const emptyParsed = parseCategoryCounts({})
    expect(emptyParsed).to.deep.equal({ state: 'valid', value: {} })

    const aggregated = aggregateRvtCategoryCountsToSourceCounts({})
    expect(aggregated.totalPhysicalCount).to.equal(0)

    const emptyModel: ExtractedModelData = {
      sourceFormat: 'revit',
      rootUnits: 'm',
      elements: [],
      declaredSystems: [],
      levels: [],
      excludedAuxiliaryCount: 0,
      hasConnectorData: false
    }

    const withEmptySnapshot = runModelValidation(emptyModel, {
      reportNo: 'MV-EMPTY-001',
      modelName: 'empty.rvt',
      sourceCounts: aggregated.sourceCounts,
      sourceCategoryCounts: aggregated.categoryCounts,
      sourceCountsOrigin: 'rvt_worker'
    })
    expect(withEmptySnapshot.summary.reconciliation.hasSourceCounts).to.equal(true)
    expect(withEmptySnapshot.summary.reconciliation.totalSourceCount).to.equal(0)
    expect(withEmptySnapshot.summary.reconciliation.totalResult).to.equal('通过')

    const withNull = runModelValidation(emptyModel, {
      reportNo: 'MV-NULL-001',
      modelName: 'null.rvt',
      sourceCounts: null
    })
    expect(withNull.summary.reconciliation.hasSourceCounts).to.equal(false)
    expect(withNull.summary.reconciliation.totalSourceCount).to.equal(null)
    expect(withNull.summary.reconciliation.totalResult).to.equal(
      '仅平台统计（未提供源端）'
    )
  })

  it('parses IFC STEP entities across lines, comments, and quoted strings', async () => {
    const sampleIfc = [
      'ISO-10303-21;',
      'HEADER;',
      "FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');",
      'ENDSEC;',
      'DATA;',
      "/* #999=IFCWALL('commented-out'); */",
      "#1=IFCPROJECT('p1',$,'Proj',$,$,$,$,$,$);",
      "#2=IFCSITE('s1',$,'Site',$,$,$,$,$,$,$,$,$,$,$);",
      "#3=IFCBUILDING('b1',$,'Bldg',$,$,$,$,$,$,$,$,$);",
      "#4=IFCBUILDINGSTOREY('st1',$,'1F',$,$,$,$,$,$,0.);",
      "#5=IFCSPACE('sp1',$,'Room1',$,$,$,$,$,$,$,$);",
      "#10=IFCWALL('w1',$,'Wall;with;semicolons',$,'Basic Wall',$,$,$);",
      "#11=IFCWALLSTANDARDCASE('w2',$,",
      "  'MultiLine Wall',$,$,$,$,$);",
      "#12=IFCDOOR('d1',$,'Door 1',$,$,$,$,$);",
      "#20=IFCBEAM('bm1',$,'Beam 1',$,$,$,$,$);",
      "#30=IFCPIPESEGMENT('ps1',$,'Pipe 1',$,$,$,$,$);",
      "#40=IFCDUCTSEGMENT('ds1',$,'Duct 1',$,$,$,$,$);",
      "#50=IFCCABLECARRIERSEGMENT('ct1',$,'Tray 1',$,$,$,$,$);",
      "#60=IFCBUILDINGELEMENTPROXY('px1',$,'Proxy 1',$,$,$,$,$);",
      "#61=IFCFLOWCONTROLLER('fc1',$,'Valve 1',$,$,$,$,$);",
      '#70=IFCCARTESIANPOINT((0.,0.,0.));',
      'ENDSEC;',
      'END-ISO-10303-21;'
    ].join('\n')

    const parsed = await parseIfcTextToSourceCounts(sampleIfc)

    expect(parsed.sourceCounts).to.deep.equal({
      architecture: 3, // 1 IFCWALL + 1 IFCWALLSTANDARDCASE + 1 IFCDOOR
      structure: 1, // 1 IFCBEAM
      water: 1, // 1 IFCPIPESEGMENT
      hvac: 1, // 1 IFCDUCTSEGMENT
      electrical: 1, // 1 IFCCABLECARRIERSEGMENT
      generic: 2 // 1 IFCBUILDINGELEMENTPROXY + 1 IFCFLOWCONTROLLER
    })
    expect(parsed.totalPhysicalCount).to.equal(9)
    expect(parsed.excludedAuxiliaryCount).to.equal(5) // project, site, building, storey, space
    expect(parsed.categoryCounts.IFCWALL).to.equal(1)
    expect(parsed.categoryCounts.IFCWALLSTANDARDCASE).to.equal(1)
    expect(parsed.categoryCounts.IFCFLOWCONTROLLER).to.equal(1)
    expect(parsed.categoryCounts.IFCCARTESIANPOINT).to.equal(undefined)
  })
})
