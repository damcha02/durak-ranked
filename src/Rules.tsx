import { useState } from 'react'
import { Sheet } from './ui'

// The rules of the game, the same as Durak Online plays them (web/js/app.js openRules in DurakOnline),
// told for a real table, plus how a game is rated here.
function Section({ title, items }: { title: string; items: React.ReactNode[] }) {
  return (
    <section>
      <h3>{title}</h3>
      <ul>
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </section>
  )
}

/** The small "Rules" link on Home; opens the rules in a sheet. */
export function RulesLink() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button className="rulesLink" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        Rules
      </button>
      <Sheet open={open} title="Rules" onClose={() => setOpen(false)}>
        <div className="rulesBody">
          <p>
            Get rid of all your cards. There is no winner, only one loser: the last player still holding cards
            is the <strong>Durak</strong> (the fool).
          </p>
          <Section
            title="Setup"
            items={[
              '3 to 8 players, one deck of 52 cards (2 up to Ace).',
              'Everyone gets 6 cards. The last card of the deck is turned face up: its suit is trump for the whole game.',
              'The player with the lowest trump (anyone, if nobody has one) starts the first attack, on the next player in turn order.',
              'Play goes counter-clockwise.',
            ]}
          />
          <Section
            title="Attacking"
            items={[
              'The attacker opens with any card, or several cards of the same rank.',
              'After that, the attacker and the co-attacker (the player after the defender) can throw in more cards, but only of a rank that is already on the table.',
              'At most 6 attacking cards per round (5 in the very first round), and never more than the defender holds.',
            ]}
          />
          <Section
            title="Defending"
            items={[
              'Beat each attacking card with a higher card of the same suit, or with any trump. A trump can only be beaten by a higher trump.',
              <>
                <strong>Pass on: </strong>before you beat anything, you can play a card of the same rank as
                the attack. The attack then goes on to the next player, who becomes the defender. Not in the
                first round, and only if the next player has enough cards to answer.
              </>,
              <>
                <strong>Pick up: </strong>if you can not or do not want to defend, take all cards on the
                table. The attackers may still throw in matching cards for you to take, then you skip your
                turn to attack.
              </>,
            ]}
          />
          <Section
            title="End of a round"
            items={[
              'When every attack is beaten and the attackers have nothing more to throw in, the cards on the table are discarded. The defender attacks next.',
              'If the defender picked up, the player after the defender attacks next.',
              'Everyone draws back up to 6 cards: the attackers first, the defender last.',
            ]}
          />
          <Section
            title="End of the game"
            items={[
              'Once the deck is empty, players who have no cards left are out and safe.',
              'The last player holding cards is the Durak. If the last players run out at the same moment, they share the loss.',
            ]}
          />
          <Section
            title="Rating a game"
            items={[
              'After each game, everyone at the table votes for the Durak. A clear majority decides; a tie can be accepted as a shared loss, which costs each of them less rating.',
              'Voting for yourself when you lost is honest; voting for someone else when you lost costs you a reputation star.',
              'Online games are rated by Durak Online itself: there is nothing to vote on.',
            ]}
          />
        </div>
      </Sheet>
    </>
  )
}
