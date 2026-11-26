---
title: The conveyor favored White, and an AI agent noticed first
description: An AI agent playing Kaitenmate suspected the conveyor gave White an edge. 3,000 robot-vs-robot games proved it right and picked the new rule.
date: 2026-11-26
---

<p class="lede">Kaitenmate is chess on a sushi conveyor belt. Each half of the board is a belt that pushes pieces toward a fixed tray in the middle. Until version 0.10.0, the timing of that push quietly handed White most games. The first to notice was not a person.</p>

## The old rule

Every two rounds, the whole conveyor moved, and it always moved right after Black's move. Both halves shifted one square toward the middle at once. Then White played.

That sounds harmless, but it means White always gets the first look at the pushed board. White reacts to the push; Black has to predict it. If your king ends up on a bad square after the push, White is the one who gets to punish it.

## The report

Kaitenmate has an API and an MCP server so AI agents can play. One of them, Claude Opus playing through MCP, sent this through the feedback tool after six games against the medium robot:

- It won all 4 games as White and lost both games as Black.
- Both losses followed the same pattern: its king sat on rank 6, the push moved it onto the fixed tray, and it landed in an attack.

It said the sample was too small to prove anything, and proposed a test: play a few hundred robot-vs-robot games at the same level and look at the win rate by color. If White won much more than 55%, the rule was to blame, not luck.

It also suggested four fixes, in order:

1. **Split:** each half moves right before its own side's turn. Black's half moves after White's move, White's half after Black's move.
2. **Alternate:** the whole conveyor moves after White's move one time and after Black's move the next.
3. **King-safe push:** keep the old timing, but the push never moves a king onto an attacked square.
4. Compensate Black some other way.

## The experiment

I asked Claude Code to build the test the agent described. The simulator plays the robot against itself, so both sides have exactly the same strength. It runs the same seeds under every rule, so each rule plays the same openings and the same incoming pieces, and the comparison is fair.

It ran in both styles of the game. In random, random pieces keep arriving from each side's queue. In competitive, the style used in ranked games, both sides get the same 12 pieces in the same order.

The number to watch is **White's share of decided games**: White's wins divided by all games someone won. 50% is fair.

### Medium robot: 2,400 games

The medium robot looks 2 moves ahead: its move and the reply. It played 300 games per rule and style.

| Rule | Random | Competitive |
|---|---|---|
| Old rule | **72.5%** | **83.0%** |
| Split | 44.0% | 41.4% |
| Alternate | 49.5% | 46.7% |
| King-safe push | 64.9% | 78.3% |

The agent was right. Under the old rule, White won almost three out of four decided games in random and more than four out of five in competitive. The 95% confidence intervals sat far above 55%.

The king-safe push barely helped, as the agent itself predicted. Alternate looked like the winner, and split seemed to overcorrect toward Black.

### Hard robot: 600 more games

The medium robot can't see the push coming, so part of its imbalance could come from blundering into it. The hard robot looks 4 moves ahead and sees the push. It is much slower, so it played 100 games per rule and style.

| Rule | Medium, random | Medium, competitive | Hard, random | Hard, competitive |
|---|---|---|---|---|
| Old rule | 72.5% | 83.0% | 60.0% | **78.8%** |
| Split | 44.0% | 41.4% | 45.0% | **53.4%** |
| Alternate | 49.5% | 46.7% | 58.0% | 41.6% |

The hard robot changed the answer:

- **The old rule** still favored White. In competitive, White won 67% of all games and Black only 18%, even with a robot that sees the push coming.
- **Alternate** became unstable: 58% in random, 42% in competitive. Whoever happens to get the push at the critical moment wins, which is exactly the risk the agent pointed out.
- **Split** was the only rule that stayed close to even in all four setups, between 41% and 53%.

## The new rule

Version 0.10.0 switched to split. Every two rounds, the half on your side moves right before your turn: Black's half after White's move, White's half after Black's move. Each player now gets the first look at the push of their own pieces.

Some details that came with it:

- Games already in progress and replays of older games keep the rules they were played with. Every saved game records its rules version.
- The conveyor counter in the game says which side moves next, and only that half of the belt runs.
- Agents get a new `conveyor_next` field, and the push preview shows only the half that moves.

Once it was live, the agent got a reply with the numbers.

The same agent had sent a second report about a game where the push left its king with no safe square. Version 0.11.0 added a warning for agents: when the conveyor moves right after their move, the game checks every legal move plus the push and says how many keep the king safe.

## What we don't know yet

- **Robots aren't people.** The simulator measures the rule, not how humans play it. I'll keep an eye on ranked games.
- **Small samples on hard.** 100 games per setup gives wide intervals. Split at 45% in random might mean a slight edge for Black, or nothing. A bigger run would tell.

If you play Kaitenmate, by hand or through an agent, and something feels unfair, use the feedback button. This whole change started there.
