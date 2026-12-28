import { relative } from 'node:path'
import { BaseSequencer, type TestSpecification } from 'vitest/node'

// Rounded durations for the slow tail of a full Vitest run (JSON reporter:
// endTime - startTime). Other files, including newly discovered ones, use
// the same baseline. Estimates only affect placement, never discovery.
const slowMs: Record<string, number> = {
  'src/pages/Trips/__tests__/saveProtocol.property.test.ts': 14700,
  'src/chat/__tests__/lattice.test.ts': 13200,
  'src/pages/Trips/__tests__/TripWorkspace.test.tsx': 10900,
  'src/pages/Trips/__tests__/TripCreate.test.tsx': 4200,
  'src/three/swarmHost.test.ts': 3600,
  'src/chat/__tests__/limSceneLoad.test.ts': 3300,
  'src/pages/LittleBite/__tests__/painter.test.ts': 3000,
  'src/pages/Trips/__tests__/InstagramSheet.test.tsx': 2800,
  'src/three/swarm.test.ts': 2700,
  'src/pages/Trips/__tests__/TripChat.test.tsx': 2100,
  'src/pages/Trips/__tests__/DayEditing.test.tsx': 2100,
  'src/pages/Trips/__tests__/TripsIndex.test.tsx': 1200,
  'src/breathflow/pages/__tests__/SessionPage.test.tsx': 1200,
  'src/pages/Trips/__tests__/DetailsDialog.test.tsx': 1200,
  'src/lib/__tests__/bootScreen.test.tsx': 1000,
  'src/pages/Trips/__tests__/CityField.test.tsx': 1000,
  'src/pages/Trips/__tests__/DateRange.test.tsx': 1000,
  'src/lib/__tests__/lazyRetry.test.ts': 900,
  'src/__tests__/App.chat.test.tsx': 800,
  'src/pages/Trips/command/__tests__/CommandPalette.test.tsx': 700,
}

export class TimingSequencer extends BaseSequencer {
  async shard(files: TestSpecification[]) {
    const { root, shard } = this.ctx.config
    if (!shard) return files

    const weighted = files.map(file => {
      const path = relative(root, file.moduleId).replaceAll('\\', '/')
      return { file, key: `${file.project.name}:${path}`, ms: slowMs[path] ?? 250 }
    }).sort((a, b) => b.ms - a.ms || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))

    const shards = Array.from({ length: shard.count }, () => ({ files: [] as TestSpecification[], ms: 0 }))
    for (const { file, ms } of weighted) {
      const lightest = shards.reduce((a, b) => a.ms <= b.ms ? a : b)
      lightest.files.push(file)
      lightest.ms += ms
    }
    return shards[shard.index - 1].files
  }
}
