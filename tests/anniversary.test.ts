import { describe, expect, it } from 'vitest'
import {
  TOURNAMENTS,
  dayName,
  featuredTournament,
  isAnniversaryDay,
  knownBadges,
  tournamentDaysLeft,
  tournamentPhase,
  zurichDate,
} from '../src/anniversary'

describe('anniversary dates (Zurich)', () => {
  it('uses the Zurich calendar day', () => {
    expect(zurichDate(new Date('2026-11-25T23:30:00Z'))).toBe('2026-11-26')
    expect(isAnniversaryDay(new Date('2026-11-25T22:59:00Z'))).toBe(false)
    expect(isAnniversaryDay(new Date('2026-11-25T23:00:00Z'))).toBe(true)
    expect(isAnniversaryDay(new Date('2026-11-26T22:59:00Z'))).toBe(true)
    expect(isAnniversaryDay(new Date('2026-11-26T23:00:00Z'))).toBe(false)
  })
  const [anniversary, christmas] = TOURNAMENTS
  it('runs the anniversary tournament on 26–27 Nov, then keeps it as a past tournament', () => {
    expect(tournamentPhase(anniversary, new Date('2026-11-20T12:00:00Z'))).toBe('hidden')
    expect(tournamentPhase(anniversary, new Date('2026-11-25T12:00:00Z'))).toBe('soon')
    expect(tournamentPhase(anniversary, new Date('2026-11-25T23:00:00Z'))).toBe('live')
    expect(tournamentPhase(anniversary, new Date('2026-11-27T22:59:00Z'))).toBe('live')
    expect(tournamentPhase(anniversary, new Date('2026-11-27T23:00:00Z'))).toBe('over')
    expect(tournamentPhase(anniversary, new Date('2026-12-30T12:00:00Z'))).toBe('over')
  })
  it('runs the Christmas tournament on 7–20 Dec with 10 games to rank, teased from the 3rd', () => {
    expect(christmas).toMatchObject({ id: 'christmas-2026', minGames: 10, start: 400, mode: 'natural' })
    expect(tournamentPhase(christmas, new Date('2026-12-02T22:59:00Z'))).toBe('hidden')
    expect(tournamentPhase(christmas, new Date('2026-12-02T23:00:00Z'))).toBe('soon')
    expect(tournamentPhase(christmas, new Date('2026-12-06T22:59:00Z'))).toBe('soon')
    expect(tournamentPhase(christmas, new Date('2026-12-06T23:00:00Z'))).toBe('live')
    expect(tournamentPhase(christmas, new Date('2026-12-20T22:59:00Z'))).toBe('live')
    expect(tournamentPhase(christmas, new Date('2026-12-20T23:00:00Z'))).toBe('over')
  })
  it('counts the days left and picks the tournament Home announces', () => {
    expect(tournamentDaysLeft(christmas, new Date('2026-12-07T08:00:00Z'))).toBe(14)
    expect(tournamentDaysLeft(christmas, new Date('2026-12-20T22:00:00Z'))).toBe(1)
    expect(featuredTournament(new Date('2026-12-01T12:00:00Z'))).toBeUndefined()
    expect(featuredTournament(new Date('2026-12-03T12:00:00Z'))?.id).toBe('christmas-2026')
    expect(featuredTournament(new Date('2026-12-05T12:00:00Z'))?.id).toBe('christmas-2026')
    expect(featuredTournament(new Date('2026-12-15T12:00:00Z'))?.id).toBe('christmas-2026')
    expect(featuredTournament(new Date('2026-12-21T12:00:00Z'))).toBeUndefined()
    expect(dayName('2026-12-20')).toBe('20 December')
  })
  it('keeps known badges in order and drops unknown ones', () => {
    expect(knownBadges(['anniversary', 'later', 'founder'])).toEqual(['founder', 'anniversary'])
    expect(knownBadges(undefined)).toEqual([])
  })
})
