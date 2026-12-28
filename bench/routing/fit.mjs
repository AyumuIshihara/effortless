#!/usr/bin/env node
// Works the table in README.md out of the public benchmarks in measures.mjs, and shows how much each figure rests on.
//   node bench/routing/fit.mjs
import { EFFORTS, MEASURES } from './measures.mjs'

const odds = percent => Math.log(percent / (100 - percent))
const mean = xs => xs.reduce((a, b) => a + b, 0) / xs.length
const error = xs => Math.sqrt(xs.reduce((a, x) => a + (x - mean(xs)) ** 2, 0) / (xs.length - 1) / xs.length)

/** Against Opus 5.6 at medium, over `measures`: each benchmark's difference in log-odds, and log of the cost ratio. */
export function against(model, effort, measures = MEASURES) {
  const i = EFFORTS.indexOf(effort), base = EFFORTS.indexOf('medium')
  return measures.map(m => ({ ability: odds(m[model][i][0]) - odds(m.opus[base][0]), cost: Math.log(m[model][i][1] / m.opus[base][1]) }))
}

/** How many of the benchmarks one setting beats another on, and the geometric mean of its cost ratio. */
export function versus([model, effort], [other, at], measures = MEASURES) {
  const i = EFFORTS.indexOf(effort), j = EFFORTS.indexOf(at)
  return {
    wins: measures.filter(m => m[model][i][0] > m[other][j][0]).length,
    cost: Math.exp(mean(measures.map(m => Math.log(m[model][i][1] / m[other][j][1])))),
  }
}

/** The cheapest Opus level that beats Sonnet at `effort` on every benchmark. */
export function cheapestOpus(effort, measures = MEASURES) {
  return EFFORTS.map(at => ({ at, ...versus(['opus', at], ['sonnet', effort], measures) })).filter(v => v.wins === measures.length).sort((a, b) => a.cost - b.cost)[0]
}

if (import.meta.main) {
  console.log('Opus 5.6 の medium を基準にした、能力の差（正答率の対数オッズの差。平均 ± 標準誤差）と 1 課題の費用の比（幾何平均）')
  for (const model of ['sonnet', 'opus', 'mythos']) for (const effort of EFFORTS) {
    const rows = against(model, effort)
    console.log(`${model.padEnd(7)}${effort.padEnd(7)} ${mean(rows.map(r => r.ability)).toFixed(2).padStart(6)} ± ${error(rows.map(r => r.ability)).toFixed(2)}   ×${Math.exp(mean(rows.map(r => r.cost))).toFixed(2)}`)
  }

  console.log('\nSonnet 5.6 の各水準を、7 つの計測の全部で上回る Opus 5.6 の水準のうち、一番安いもの（かっこは、計測を 1 つずつ除いたときの費用の比の範囲）')
  for (const effort of EFFORTS) {
    const best = cheapestOpus(effort)
    if (!best) { console.log(`sonnet ${effort.padEnd(7)} なし`); continue }
    const without = MEASURES.map(m => versus(['opus', best.at], ['sonnet', effort], MEASURES.filter(x => x !== m)).cost)
    console.log(`sonnet ${effort.padEnd(7)} opus ${best.at.padEnd(7)} ×${best.cost.toFixed(2)}（${Math.min(...without).toFixed(2)}〜${Math.max(...without).toFixed(2)}）`)
  }

  console.log('\n同じ水準の Mythos と Opus')
  for (const effort of EFFORTS) {
    const { wins, cost } = versus(['mythos', effort], ['opus', effort])
    console.log(`${effort.padEnd(7)} Mythos が上の計測 ${wins}/${MEASURES.length}、費用 ×${cost.toFixed(2)}`)
  }
}
