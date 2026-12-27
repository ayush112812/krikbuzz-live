import { overs } from '@krikbuzz/shared'
import type { Card, Cards } from './cards.js'
import { dismissals } from './Feed.js'

export function Figures({ card, full = false }: { card: Card; full?: boolean }) {
  const { crease, partnership, extras } = card
  const batters = full
    ? card.batting
    : card.batting
        .filter((b) => b.status === 'batting')
        .sort((a, b) => Number(b.player === crease?.striker) - Number(a.player === crease?.striker))
  const bowlers = full ? card.bowling : card.bowling.filter((b) => b.player === crease?.bowler)
  return (
    <>
      <table aria-label="Batting">
        <thead>
          <tr>
            <th>Batter</th>
            <th abbr="Runs">R</th>
            <th abbr="Balls">B</th>
            <th>4s</th>
            <th>6s</th>
            <th abbr="Strike rate">SR</th>
          </tr>
        </thead>
        <tbody>
          {batters.map((b) => {
            const out = b.dismissal
            const striker = b.player === crease?.striker
            return (
              <tr key={b.player}>
                <th scope="row">
                  {b.player}
                  {striker && (
                    <span className="strike" aria-hidden="true">
                      {' '}
                      *
                    </span>
                  )}
                  {full ? (
                    <small>
                      {out
                        ? dismissals[out.wicketType] + (out.bowler ? ' · ' + out.bowler : '')
                        : striker
                          ? 'On strike'
                          : crease
                            ? 'Non-striker'
                            : 'Not out'}
                    </small>
                  ) : (
                    <span className="sr-only">{striker ? ' on strike' : ' non-striker'}</span>
                  )}
                </th>
                <td className="font-bold">{b.runs}</td>
                <td>{b.ballsFaced}</td>
                <td>{b.fours}</td>
                <td>{b.sixes}</td>
                <td>{b.strikeRate.toFixed(2)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {full && (
        <div className="table-note">
          <b>Extras {Object.values(extras).reduce((sum, n) => sum + n, 0)}</b> · Wides {extras.wide}{' '}
          · No-balls {extras.noBall} · Byes {extras.bye} · Leg byes {extras.legBye}
        </div>
      )}
      {partnership && (
        <p className="table-note flex flex-wrap justify-between gap-1">
          <span>
            Partnership{' '}
            <b>
              {partnership.runs} ({partnership.legalBalls}{' '}
              {partnership.legalBalls === 1 ? 'ball' : 'balls'})
            </b>
          </span>
          <span>
            <b className="strike">*</b> On strike
          </span>
        </p>
      )}
      <table aria-label="Bowling">
        <thead>
          <tr>
            <th>Bowler</th>
            <th abbr="Overs">O</th>
            <th abbr="Maidens">M</th>
            <th abbr="Runs">R</th>
            <th abbr="Wickets">W</th>
            <th abbr="Economy">Econ</th>
          </tr>
        </thead>
        <tbody>
          {bowlers.map((b) => (
            <tr key={b.player}>
              <th scope="row">
                {b.player}
                {full && b.player === crease?.bowler && <small>Bowling now</small>}
              </th>
              <td>{b.overs}</td>
              <td>{b.maidens}</td>
              <td>{b.runs}</td>
              <td className="font-bold">{b.wickets}</td>
              <td>{b.legalBalls ? b.economy.toFixed(2) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {full && !!card.fallOfWickets.length && (
        <div className="table-note">
          <h3 className="mb-2 font-bold">Fall of wickets</h3>
          <ol>
            {card.fallOfWickets.map((fall, i) => (
              <li key={fall.delivery} className="flex gap-3 py-1">
                <b>
                  {fall.runs}/{i + 1}
                </b>
                {fall.player}
                <span className="ml-auto shrink-0">{overs(fall.legalBalls)} ov</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </>
  )
}

export function Scorecard({
  cards,
  selected,
  select,
}: {
  cards: Cards
  selected: number | null
  select: (inning: number | null) => void
}) {
  const card = cards.find((c) => c.innings === selected) ?? cards.at(-1)!
  return (
    <section className="figures sheet" aria-label="Full scorecard">
      <div className="innings" role="group" aria-label="Select innings">
        {cards.map((item) => (
          <button
            key={item.innings}
            aria-pressed={card === item}
            onClick={() => select(item.crease ? null : item.innings)}
          >
            <span>
              {item.innings === 1 ? '1st' : '2nd'} innings · {item.battingTeam}
            </span>
            <strong>
              {item.runs}/{item.wickets}
            </strong>{' '}
            {item.overs} ov
          </button>
        ))}
      </div>
      <button
        className="recap-jump"
        onClick={() => {
          const recaps = document.getElementById('recap-title')
          recaps?.focus({ preventScroll: true })
          recaps?.scrollIntoView()
        }}
      >
        Recaps ↓
      </button>
      <h2 className="card-label">
        {card.battingTeam} {card.crease ? 'batting' : 'innings complete'}
      </h2>
      <p className="card-stats">
        {card.runs}/{card.wickets} · {card.overs} ov · Run rate {card.runRate.toFixed(2)}
      </p>
      <details className="card-stats">
        <summary className="cursor-pointer py-2">Delivery counts</summary>
        {card.legalBalls} legal {card.legalBalls === 1 ? 'ball' : 'balls'} · {card.deliveries}{' '}
        {card.deliveries === 1 ? 'attempt' : 'attempts'}
      </details>
      <Figures card={card} full />
    </section>
  )
}
