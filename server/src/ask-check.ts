import type { Game } from './cricket/game.js'
import { clarify, unsupported, type Operation, type References, type Plan } from './ask-plan.js'

const cues: Record<string, RegExp> = {
  score: /\b(score|total|runs|scoreboard|standing)\b/,
  wickets: /\b(wickets?|outs?|dismissals?|gire)\b/,
  batting: /\b(bat(?:ting|ters?)?|crease|strike|striker|figures|stats)\b/,
  bowling: /\b(bowl(?:ing|er)?|figures|stats|conceded)\b/,
  runRate: /\b(run rate|rr|crr|scoring rate)\b/,
  requiredRate: /\b(required|need\w*|asking|chase|rrr)\b/,
  target: /\btarget\b/,
  needed: /\b(need\w*|require\w*|chahiye|to win)\b/,
  remaining: /\b(left|remaining|remain|to go)\b/,
  runs: /\b(runs?|scor\w*|banaye|made)\b/,
  strikeRate: /\b(strike rate|sr)\b/,
  fours: /\bfours?\b/,
  sixes: /\b(six|sixes)\b/,
  boundaries: /\bboundar(?:y|ies)\b/,
  economy: /\b(econom\w*|economy rate)\b/,
  extras: /\bextras?\b/,
  wide: /\bwides?\b/,
  noBall: /\bno ?balls?\b/,
  bye: /\bbyes?\b/,
  legBye: /\bleg ?byes?\b/,
  dots: /\b(?:dots?|dotballs?)\b/,
}
const rank = /\b(top|best|most(?! recent)|highest|lead\w*|zyada|maximum|greatest|lowest economy)\b/
const consecutive = /\b(streak|consecutive|successive|longest|sequence|row|back to back|straight)\b/
const dismissed = /\b(dismiss\w*|out|wickets?|fell|falls?)\b/
const rate = /\b(rate|rrr|rr|crr)\b/
const latest = /\b(last|latest|recent|previous)\b/

// Only an unqualified ranking may use a conventional metric. Leave all
// qualifiers, including team, innings and named players, to the usual checks.
function rankingDefault(r: References) {
  if (r.mentions.length) return
  const subject = r.text
    .replace(/\.$/, '')
    .replace(
      / (in|of) (the |this )?(game|match|(?:first|second|1st|2nd|current|active|this) innings|innings [12])$/,
      '',
    )
    .replace(/ (for|of) (\w+)$/, (suffix, _, side: string) =>
      r.teams.some((t) => t.toLowerCase() === side) ? '' : suffix,
    )
  const role =
    /^(?:who(?: is| was)? )?(?:the )?(?:best|top|leading) (batter|batsman|batswoman|bowler)$/.exec(
      subject,
    )?.[1]
  if (role) return role === 'bowler' ? 'wickets' : 'runs'
}

function rankingHelp(q: string) {
  if (cues.dots!.test(q))
    return clarify(
      'Do you want the batter who faced the most dot balls in this game or in one innings?',
    )
  if (/\bbowlers?\b/.test(q))
    return clarify('Do you mean the most wickets taken or the lowest economy rate?')
  if (/\b(batters?|batsm[ae]n|batswom[ae]n)\b/.test(q))
    return clarify('Do you mean the most runs scored or the highest strike rate?')
  return clarify()
}

function compatible(
  { name, metric: m, player, bowler }: Operation,
  r: References,
  defaultMetric?: string,
) {
  const { text: q, mentions, over, recent, phase, after, label, seq } = r
  const named = [player, bowler].filter(Boolean)
  if (named.length !== mentions.length || named.some((p, i) => p !== mentions[i])) return false
  if (named.length && /\b(vs|versus|against|facing)\b/.test(q) && name !== 'get_head_to_head')
    return false
  if (
    named.length &&
    !['get_player_stats', 'get_head_to_head', 'get_dismissals', 'get_extras'].includes(name)
  )
    return false
  if ((label || seq !== undefined) && name !== 'get_delivery_events') return false
  if (r.scoreAt !== undefined && (name !== 'get_match_state' || m !== 'score')) return false
  if (phase && name !== 'get_phase_stats' && name !== 'compare_innings') return false
  if (over && !['get_over_stats', 'compare_innings', 'get_extras'].includes(name)) return false
  if (recent && name !== 'get_over_stats') return false
  if (after && name !== 'compare_innings') return false
  if (rank.test(q) && !['get_leaders', 'get_over_stats', 'get_partnerships'].includes(name))
    return false
  const cue = (key: string) => cues[key]!.test(q)
  if (cue('dots') && m !== 'dotsFaced' && m !== 'dots') return false
  const extra = ['legBye', 'bye', 'noBall', 'wide', 'extras'].find(cue)
  if (extra && name !== 'get_extras') return false
  if (/\b(partnerships?|stand)\b/.test(q) && name !== 'get_partnerships') return false
  if (
    /\b(streak|consecutive|successive|longest|row|back to back|straight)\b/.test(q) &&
    name !== 'get_streaks'
  )
    return false
  if (
    ['get_phase_stats', 'get_over_stats', 'compare_innings'].includes(name) &&
    (cue('boundaries') ||
      cue('strikeRate') ||
      cue('economy') ||
      cue('dots') ||
      rate.test(q) ||
      /\b(sixes|fours|bowler|batter|six(?! overs?)|four(?! overs?))\b/.test(q))
  )
    return false
  const metric = () => {
    if (m === 'dotsFaced')
      return (
        cue('dots') &&
        !consecutive.test(q) &&
        !rate.test(q) &&
        !['runs', 'wickets', 'economy', 'sixes', 'fours', 'boundaries', 'strikeRate'].some(cue)
      )
    if (cue('strikeRate')) return m === 'strikeRate'
    if (cue('economy')) return m === 'economy' && !/\b(highest|maximum)\b/.test(q)
    if (/\b(concede\w*|gave away|given away)\b/.test(q)) return m === 'bowling'
    const focus = ['sixes', 'fours', 'boundaries', 'wickets'].filter(cue)
    return focus.length ? focus.includes(m) : cue(m)
  }
  switch (name) {
    case 'get_match_state':
      if (
        !cue(m) ||
        (r.scoreAt === undefined && /\bovers?\b/.test(q)) ||
        /\b(partnership|dismissed|last|powerplay|extras?|batter|player|sixes|fours|boundaries|dots|he|she|his|her|him)\b/.test(
          q,
        )
      )
        return false
      if (rate.test(q))
        return m === (cue('requiredRate') ? 'requiredRate' : 'runRate') && !cue('strikeRate')
      if (cue('needed')) return m === 'needed'
      if (cue('remaining')) return m === 'remaining' && /\b(balls?|deliveries)\b/.test(q)
      if (cue('wickets') && !/\bscore\b/.test(q))
        return m === 'wickets' && !/\b(bowlers?|in hand)\b/.test(q)
      return ['score', 'target', 'wickets', 'batting', 'bowling'].includes(m)
    case 'get_leaders':
      return (
        rank.test(q) &&
        (defaultMetric ? m === defaultMetric : metric()) &&
        !/\bovers?\b/.test(q) &&
        (!/\b(batters?|batsm[ae]n|batswom[ae]n)\b/.test(q) ||
          !['economy', 'wickets'].includes(m)) &&
        (!/\bbowlers?\b/.test(q) || ['economy', 'wickets'].includes(m))
      )
    case 'get_player_stats':
      return (
        metric() &&
        (['wickets', 'economy', 'bowling'].includes(m) ? !!bowler && !player : !!player && !bowler)
      )
    case 'get_over_stats':
      if (
        !/\bovers?\b/.test(q) ||
        (!cue('runs') && !cue('wickets') && !cue('score') && !/\b(stats|summary|figures)\b/.test(q))
      )
        return false
      if (m === 'highest') return !over && rank.test(q) && cue('runs') && !cue('wickets')
      return !!over && !rank.test(q) && (m === 'recent') === recent
    case 'get_phase_stats':
      return m === phase && !r.comparing
    case 'get_extras': {
      return !player && m === extra
    }
    case 'get_dismissals':
      return (
        dismissed.test(q) &&
        !bowler &&
        (m === 'player'
          ? !!player
          : !player &&
            (m === 'last' ? latest.test(q) : !latest.test(q) && /\b(all|list|who)\b/.test(q)))
      )
    case 'get_partnerships':
      return (
        /\b(partnerships?|stand)\b/.test(q) && (m === 'highest') === rank.test(q) && !latest.test(q)
      )
    case 'get_head_to_head':
      return (
        !!player &&
        !!bowler &&
        /\b(against|off|versus|vs|facing)\b/.test(q) &&
        cue('runs') &&
        !cue('strikeRate') &&
        !cue('boundaries') &&
        !cue('sixes') &&
        !cue('fours')
      )
    case 'get_streaks':
      return consecutive.test(q) && cue(m)
    case 'compare_innings':
      return r.comparing && (after ? m === 'after' : m === phase)
    case 'get_delivery_events':
      if (seq !== undefined || label) return m === (label ? 'label' : 'sequence')
      if (!latest.test(q)) return false
      if (cue('sixes')) return m === 'six'
      if (cue('fours')) return m === 'four'
      if (cue('wickets')) return m === 'wicket'
      return m === 'latest' && /\b(ball|delivery)\b/.test(q)
  }
}

type TeamRole = 'batting' | 'bowling'
export type Query = Operation & {
  innings: 1 | 2 | 'game'
  teamRole?: TeamRole
  defaultMetric?: 'runs' | 'wickets'
}

// The same innings records the fielding side's wickets taken and the batting
// side's wickets lost. Bind the perspective once for both selection and prose.
function teamRole(o: Operation, r: References): TeamRole | null | undefined {
  const wickets = o.name === 'get_match_state' && o.metric === 'wickets'
  if (!wickets && o.name !== 'get_extras') return
  const batting = wickets
    ? /\b(lose|loses|losing|lost|fell|fallen|gire)\b/.test(r.text)
    : /\b(receive[ds]?|receiving|got|get|earned|awarded)\b/.test(r.text)
  const bowling = wickets
    ? /\b(take[sn]?|taking|took|claim(?:ed|s)?|pick(?:ed)? up)\b/.test(r.text)
    : /\b(concede[ds]?|conceding|bowl(?:s|ed|ing)?|deliver(?:s|ed)?|gave away|given away)\b/.test(
        r.text,
      )
  if (batting && (bowling || o.bowler)) return null
  if (batting) return 'batting'
  if (bowling || o.bowler || /\bby\b/.test(r.text)) return 'bowling'
  return r.teams.length ? null : 'batting'
}

function scope(o: Operation, r: References, game: Game, role?: TeamRole) {
  const { name, metric } = o
  const both = name === 'compare_innings'
  if (both) return 'game'
  if (r.teams.length > 1 || (r.comparing && !o.player && !r.whole)) return
  const bowling =
    (!!o.bowler && !o.player) ||
    metric === 'bowling' ||
    (name === 'get_leaders' && ['wickets', 'economy'].includes(metric)) ||
    role === 'bowling'
  const team = r.teams[0]
  // The chase may not exist yet. Derive the batting order from the captured game.
  const first = game.firstInnings ?? game.current
  const side = bowling ? first.bowlingTeam : first.battingTeam
  const teamInnings = team ? (team === side ? 1 : 2) : undefined
  if (teamInnings && r.innings && r.innings !== teamInnings) return
  if (teamInnings || r.innings) return teamInnings ?? r.innings
  if (
    r.whole ||
    (/\bin (the|this) (game|match)\b/.test(r.text) &&
      ['get_extras', 'get_dismissals'].includes(name)) ||
    metric === 'highest' ||
    [
      'get_leaders',
      'get_player_stats',
      'get_head_to_head',
      'get_delivery_events',
      'get_streaks',
    ].includes(name) ||
    (name === 'get_extras' && o.bowler) ||
    (name === 'get_dismissals' && o.player)
  )
    return 'game'
  return game.current.innings
}

export function checkPlan(proposal: Plan, r: References, game: Game) {
  const ranking = rank.test(r.text)
  if (ranking && cues.dots!.test(r.text) && !consecutive.test(r.text)) {
    const batting =
      /\b(batters?|batsm[ae]n|batswom[ae]n|batting|strikers?|face[ds]?|facing|play(?:ed|s|ing)?)\b/.test(
        r.text,
      )
    const bowling = /\b(bowl(?:ers?|ed|ing|s)?|deliver(?:ed|ing|s)?)\b/.test(r.text)
    if (batting === bowling)
      return clarify('Do you mean dot balls faced by a batter or bowled by a bowler?')
    if (bowling)
      return {
        status: 'unsupported',
        answer:
          'I can rank batters by dot balls faced, but I can’t rank bowlers by dot balls bowled.',
      } as const
  }
  if (proposal.status === 'unsupported') return unsupported
  if (
    ranking &&
    /\b(not|except|excluding|without|never|least|fewest|worst|other than|rather than)\b|n['’]t\b/.test(
      r.text,
    )
  )
    return clarify('Please ask for one ranking without exclusions.')
  if (proposal.status === 'clarify') return ranking ? rankingHelp(r.text) : clarify()
  const defaultMetric = rankingDefault(r)
  const queries: Query[] = []
  for (const op of proposal.operations) {
    const role = teamRole(op, r)
    if (role === null) return clarify('Do you mean the batting side or the bowling side?')
    const innings = scope(op, r, game, role)
    if (
      !innings ||
      !compatible(op, r, defaultMetric) ||
      queries.some((q) => q.name === op.name && q.metric === op.metric)
    )
      return ranking ? rankingHelp(r.text) : clarify()
    if (innings !== 'game' && (op.player || op.bowler)) {
      const first = game.firstInnings ?? game.current
      const batting = innings === 1 ? first.battingTeam : first.bowlingTeam
      const bowling = innings === 1 ? first.bowlingTeam : first.battingTeam
      if (
        (op.player && !game.roster[batting].includes(op.player)) ||
        (op.bowler && !game.roster[bowling].includes(op.bowler))
      )
        return clarify('That player and role don’t match the specified innings.')
    }
    if (
      innings === 'game' &&
      (op.name === 'get_match_state' ||
        op.metric === 'current' ||
        op.metric === 'recent' ||
        op.metric === 'over' ||
        op.name === 'get_phase_stats')
    )
      return clarify('Which innings do you mean?')
    queries.push({
      ...op,
      innings,
      ...(role && { teamRole: role }),
      ...(defaultMetric && { defaultMetric }),
    })
  }
  return queries
}
