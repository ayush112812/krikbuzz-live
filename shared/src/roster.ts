export const demoRoster = {
  Coast: [
    'A. Rao',
    'P. Das',
    'I. Bose',
    'M. Shah',
    'R. Joshi',
    'V. Menon',
    'S. Nair',
    'K. Roy',
    'T. Reddy',
    'N. Sen',
    'J. Singh',
  ],
  Hills: [
    'L. Jain',
    'S. Ali',
    'D. Patel',
    'Y. Kapoor',
    'Z. Malik',
    'H. Kumar',
    'G. Dev',
    'M. Gill',
    'S. Khan',
    'A. Paul',
    'R. Soni',
  ],
} as const

export type Team = keyof typeof demoRoster
export type Roster = Record<Team, readonly string[]>

// The seeded game opens with S. Khan. Five bowlers cycle through four spells each.
export function bowlingOrder(players: readonly string[]) {
  return [8, 9, 10, 7, 6].map((index) => players[index]!)
}
