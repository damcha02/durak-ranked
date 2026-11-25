import { describe, expect, it } from 'vitest'
import { isAnniversaryDay, knownBadges, tournamentPhase, zurichDate } from '../src/anniversary'

describe('anniversary dates (Zurich)', () => {
  it('uses the Zurich calendar day', () => {
    expect(zurichDate(new Date('2026-11-25T23:30:00Z'))).toBe('2026-11-26')
    expect(isAnniversaryDay(new Date('2026-11-25T22:59:00Z'))).toBe(false)
    expect(isAnniversaryDay(new Date('2026-11-25T23:00:00Z'))).toBe(true)
    expect(isAnniversaryDay(new Date('2026-11-26T22:59:00Z'))).toBe(true)
    expect(isAnniversaryDay(new Date('2026-11-26T23:00:00Z'))).toBe(false)
  })
  it('runs the tournament on 26–27 Nov and shows the result for a week', () => {
    expect(tournamentPhase(new Date('2026-11-20T12:00:00Z'))).toBe('hidden')
    expect(tournamentPhase(new Date('2026-11-25T12:00:00Z'))).toBe('soon')
    expect(tournamentPhase(new Date('2026-11-25T23:00:00Z'))).toBe('live')
    expect(tournamentPhase(new Date('2026-11-27T22:59:00Z'))).toBe('live')
    expect(tournamentPhase(new Date('2026-11-27T23:00:00Z'))).toBe('over')
    expect(tournamentPhase(new Date('2026-12-03T22:00:00Z'))).toBe('over')
    expect(tournamentPhase(new Date('2026-12-03T23:00:00Z'))).toBe('hidden')
  })
  it('keeps known badges in order and drops unknown ones', () => {
    expect(knownBadges(['anniversary', 'later', 'founder'])).toEqual(['founder', 'anniversary'])
    expect(knownBadges(undefined)).toEqual([])
  })
})
