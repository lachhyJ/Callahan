import { describe, expect, it } from 'vitest'
import { watchBuildLabel } from './buildInfo'

describe('watchBuildLabel', () => {
  it.each([
    [null, '3af0421', null],
    ['3af0421 10 Dec', '3af0421', 'watch app: 3af0421 10 Dec'],
    ['3af0421+ 10 Dec', '3af04219', 'watch app: 3af0421+ 10 Dec'],
    ['3af0421 10 Dec', 'c6ef184', 'watch app: 3af0421 10 Dec (update available)'],
    ['3af0421 10 Dec', null, 'watch app: 3af0421 10 Dec'],
  ])('labels %s against %s', (build, latest, expected) => {
    expect(watchBuildLabel(build, latest)).toBe(expected)
  })
})
