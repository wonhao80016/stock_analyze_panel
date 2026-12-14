import { useEffect, useRef } from 'react'
import * as echarts from 'echarts'
import type { ECharts, EChartsOption } from 'echarts'
import type { StrategyBacktestBenchmarkEntry, StrategyBacktestResult } from '@/lib/api'
import { useChartTheme, withAlpha, type ChartTheme } from '@/lib/theme'

type EquityPoint = StrategyBacktestResult['equity_curve'][number]
type DrawdownPoint = StrategyBacktestResult['drawdown_curve'][number]

export interface BenchmarkLine {
  id: string
  name: string
  curve: { date: string; close?: number; value: number }[]
}

interface Props {
  equityCurve: EquityPoint[]
  drawdownCurve: DrawdownPoint[]
  benchmarkEntries?: StrategyBacktestBenchmarkEntry[]
  benchmarkCurves?: StrategyBacktestResult['benchmark_curves']
  initialCapital?: number | null
  height?: number
}

const BENCHMARK_STYLES: Record<string, { color: (theme: ChartTheme) => string; type: 'dashed' | 'dotted' }> = {
  taiex: { color: theme => withAlpha(theme.textStrong, 0.6), type: 'dashed' },
  '0050_tr': { color: theme => theme.text, type: 'dotted' },
}

export function benchmarkLines(
  entries: StrategyBacktestBenchmarkEntry[] | undefined,
  curves: StrategyBacktestResult['benchmark_curves'],
): BenchmarkLine[] {
  return (entries ?? []).flatMap(entry => {
    const curve = curves?.[entry.id]
    return curve && curve.length > 0 ? [{ id: entry.id, name: entry.label, curve }] : []
  })
}

function finiteValue(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function normalizeCurve<T extends { date: string; value: number }>(points: T[]): Map<string, number | null> {
  const first = points.map(point => finiteValue(point.value)).find(value => value != null && value !== 0)
  return new Map(points.map(point => {
    const value = finiteValue(point.value)
    return [point.date, value == null || first == null ? null : value / first * 100]
  }))
}

/**
 * A benchmark held with the initial capital from the first equity session, on the equity line's scale.
 * Left out unless its curve starts on that session, so it never starts from a later base.
 */
function benchmarkSeriesValues(
  line: BenchmarkLine,
  equityCurve: EquityPoint[],
  initialCapital: number,
): Map<string, number | null> | null {
  const firstEquity = equityCurve.find(point => finiteValue(point.value) != null && point.value !== 0)
  const base = line.curve[0]
  const baseClose = finiteValue(base?.close ?? base?.value)
  if (!firstEquity || !base || base.date !== equityCurve[0]?.date || baseClose == null || baseClose === 0) return null
  return new Map(line.curve.map(point => {
    const close = finiteValue(point.close ?? point.value)
    return [point.date, close == null ? null : initialCapital * close / baseClose / firstEquity.value * 100]
  }))
}

export function buildBacktestEquityOption(
  equityCurve: EquityPoint[],
  drawdownCurve: DrawdownPoint[],
  theme: ChartTheme,
  benchmarks: BenchmarkLine[] = [],
  initialCapital?: number | null,
): EChartsOption {
  const dates = [...new Set([
    ...equityCurve.map(point => point.date),
    ...drawdownCurve.map(point => point.date),
  ])].sort()
  const equityByDate = normalizeCurve(equityCurve)
  const drawdownByDate = new Map(drawdownCurve.map(point => [point.date, finiteValue(point.value)]))
  const capital = finiteValue(initialCapital)
  const benchmarkSeries = capital == null || capital <= 0 ? [] : benchmarks.flatMap(line => {
    const values = benchmarkSeriesValues(line, equityCurve, capital)
    if (!values) return []
    const style = BENCHMARK_STYLES[line.id]
    const color = style?.color(theme)
    return [{
      name: line.name,
      type: 'line' as const,
      symbol: 'none',
      connectNulls: true,
      data: dates.map(date => values.get(date) ?? null),
      lineStyle: { width: 1.5, type: style?.type ?? 'dashed', ...(color ? { color } : {}) },
      ...(color ? { itemStyle: { color } } : {}),
    }]
  })

  return {
    animation: false,
    backgroundColor: 'transparent',
    color: [theme.accent, withAlpha(theme.text, 0.45)],
    tooltip: {
      trigger: 'axis',
      backgroundColor: theme.tooltipBg,
      borderColor: theme.tooltipBorder,
      textStyle: { color: theme.tooltipText, fontSize: 11 },
    },
    legend: {
      top: 0,
      right: 8,
      textStyle: { color: theme.text, fontSize: 11 },
      data: ['策略淨值', ...benchmarkSeries.map(series => series.name), '回撤'],
    },
    grid: { left: 58, right: 58, top: 36, bottom: 32 },
    xAxis: {
      type: 'category',
      boundaryGap: false,
      data: dates,
      axisLine: { lineStyle: { color: theme.grid } },
      axisTick: { show: false },
      axisLabel: { color: theme.text, fontSize: 10, hideOverlap: true },
    },
    yAxis: [
      {
        type: 'value',
        scale: true,
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: { lineStyle: { color: theme.grid } },
        axisLabel: { color: theme.text, fontSize: 10 },
      },
      {
        type: 'value',
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: { show: false },
        axisLabel: { color: theme.text, fontSize: 10, formatter: '{value}%' },
      },
    ],
    series: [
      {
        name: '策略淨值',
        type: 'line',
        symbol: 'none',
        data: dates.map(date => equityByDate.get(date) ?? null),
        lineStyle: { width: 2 },
        areaStyle: { opacity: 0.08 },
      },
      {
        name: '回撤',
        type: 'line',
        yAxisIndex: 1,
        symbol: 'none',
        data: dates.map(date => {
          const value = drawdownByDate.get(date)
          return value == null ? null : value * 100
        }),
        lineStyle: { width: 1 },
        areaStyle: { opacity: 0.05 },
      },
      ...benchmarkSeries,
    ],
  }
}

export function BacktestEquityChart({
  equityCurve,
  drawdownCurve,
  benchmarkEntries,
  benchmarkCurves,
  initialCapital,
  height = 300,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<ECharts | null>(null)
  const resizeObserverRef = useRef<ResizeObserver | null>(null)
  const theme = useChartTheme()

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const chart = chartRef.current ?? echarts.init(container, undefined, { renderer: 'canvas' })
    chartRef.current = chart
    const benchmarks = benchmarkLines(benchmarkEntries, benchmarkCurves)
    chart.setOption(buildBacktestEquityOption(equityCurve, drawdownCurve, theme, benchmarks, initialCapital), true)

    if (!resizeObserverRef.current) {
      resizeObserverRef.current = new ResizeObserver(() => chart.resize())
      resizeObserverRef.current.observe(container)
    }
  }, [benchmarkCurves, benchmarkEntries, drawdownCurve, equityCurve, initialCapital, theme])

  useEffect(() => () => {
    resizeObserverRef.current?.disconnect()
    chartRef.current?.dispose()
    chartRef.current = null
  }, [])

  return <div ref={containerRef} role="img" aria-label="回測淨值與回撤曲線" style={{ height }} className="w-full" />
}
