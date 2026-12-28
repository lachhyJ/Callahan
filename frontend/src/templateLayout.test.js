import { describe, expect, it } from 'vitest'
import { layoutRearranged, layoutToSave, templateBackedLayout } from './templateLayout'

// 'a b+ c' is three slots, b linked to c.
const layout = (text) => text.split(' ').map((s, i) => ({
  workoutTemplateExerciseId: s[0], exerciseOrder: i, supersetWithNext: s.endsWith('+'),
}))
const text = (slots) => slots.map((s) => s.workoutTemplateExerciseId + (s.supersetWithNext ? '+' : '')).join(' ')

describe('layoutRearranged', () => {
  it.each([
    ['nothing changed', 'a b+ c', 'a b+ c', false],
    ['one removed', 'a b c', 'a c', false],
    ['last of a superset removed', 'a b+ c', 'a b', false],
    ['middle of a superset removed', 'a+ b+ c', 'a+ c', false],
    ['reordered', 'a b c', 'b a c', true],
    ['reordered with one removed', 'a b c', 'c a', true],
    ['unlinked', 'a+ b c', 'a b c', true],
    ['linked', 'a b c', 'a+ b c', true],
  ])('%s', (_, baseline, current, expected) => {
    expect(layoutRearranged(layout(baseline), layout(current))).toBe(expected)
  })
})

describe('layoutToSave', () => {
  it.each([
    ['puts a removed exercise back after the one it followed', 'a b c d', 'c a b', 'c d a b'],
    ['puts a removed first exercise back first', 'a b c', 'c b', 'a c b'],
    ['keeps a removed superset member linked', 'a b+ c d', 'd a b', 'd a b+ c'],
    ['keeps it linked when it led the superset', 'a b+ c d', 'd a c', 'd a b+ c'],
    ['keeps it linked from the middle', 'd a+ b+ c', 'a+ c d', 'a+ b+ c d'],
    ['keeps a wholly removed superset together', 'a b+ c d', 'd a', 'd a b+ c'],
    ['does not split a superset made this session', 'a b c d', 'a+ c d', 'a+ c b d'],
  ])('%s', (_, baseline, current, expected) => {
    const saved = layoutToSave(layout(baseline), layout(current))
    expect(text(saved)).toBe(expected)
    expect(saved.map((s) => s.exerciseOrder)).toEqual(saved.map((_s, i) => i))
  })
})

it('leaves ad-hoc exercises out of a layout', () => {
  expect(templateBackedLayout([{ workoutTemplateExerciseId: 7, supersetWithNext: false }, { exerciseId: 3 }]))
    .toEqual([{ workoutTemplateExerciseId: 7, exerciseOrder: 0, supersetWithNext: false }])
})
