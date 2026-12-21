"""Built-in matrix strategies' entry rules restated as ordered, labelled conditions.

Lives outside the strategy files to keep their versions; tests assert the conditions AND to entry.
"""
# ruff: noqa: RUF001 - labels are user-facing Chinese text written with the multiplication sign.
from __future__ import annotations

import inspect
from collections.abc import Callable
from dataclasses import dataclass
from types import FunctionType, ModuleType
from typing import Any

import numpy as np

from app.backtest.matrix import (
    MarketDataMatrix,
    _activate_valid_bar_index,
    cross_above,
    matrix_feature,
    valid_rolling_max,
    valid_rolling_mean,
    valid_rolling_min,
    valid_rolling_quantile,
    valid_rolling_sum,
)
from app.backtest.matrix import valid_shift as shift

PRICE = "price"
FRACTION = "fraction"
PERCENT = "percent"
RATIO = "ratio"
AMOUNT = "amount"
SHARES = "shares"
NUMBER = "number"


@dataclass(frozen=True)
class Condition:
    """One entry condition; value and threshold, when set, are what the mask compares, for display."""

    label: str
    mask: np.ndarray
    unit: str = NUMBER
    value: np.ndarray | None = None
    value_label: str | None = None
    threshold: np.ndarray | float | None = None
    threshold_label: str | None = None

    def value_at(self, row: int, asset: int) -> float | None:
        return _finite(self.value[row, asset]) if self.value is not None else None

    def threshold_at(self, row: int, asset: int) -> float | None:
        if self.threshold is None:
            return None
        if isinstance(self.threshold, np.ndarray):
            return _finite(self.threshold[row, asset])
        return _finite(self.threshold)


def _finite(value: Any) -> float | None:
    number = float(value)
    return number if np.isfinite(number) else None


def _num(value: float) -> str:
    return f"{float(value):g}"


def _pct(fraction: float) -> str:
    return f"{float(fraction) * 100:g}%"


def _amount(yuan: float) -> str:
    yuan = float(yuan)
    if yuan >= 1e8:
        return f"{yuan / 1e8:g} 億"
    if yuan >= 1e4:
        return f"{yuan / 1e4:g} 萬"
    return f"{yuan:g} 元"


def _ratio(numerator: np.ndarray, denominator: np.ndarray) -> np.ndarray:
    with np.errstate(divide="ignore", invalid="ignore"):
        return np.asarray(numerator, dtype=np.float64) / np.asarray(denominator, dtype=np.float64)


def _above(label: str, left: np.ndarray, right: np.ndarray, left_label: str, right_label: str) -> Condition:
    return Condition(label, left > right, PRICE, left, left_label, right, right_label)


def _close_above_open(market: MarketDataMatrix) -> Condition:
    return _above("收盤 > 開盤", market.close, market.open, "收盤", "開盤")


def _close_above_prev_high(market: MarketDataMatrix) -> Condition:
    return _above("收盤 > 前日高點", market.close, shift(market.high, 1), "收盤", "前日高點")


def _vol_ratio_at_least(market: MarketDataMatrix, minimum: float) -> Condition:
    ratio = matrix_feature(market, "vol_ratio_5d")
    return Condition(f"量比 ≥ {_num(minimum)}", ratio >= minimum, RATIO, ratio, "量比", minimum, "門檻")


def _change_above(market: MarketDataMatrix, min_change_pct: float) -> Condition:
    change = matrix_feature(market, "change_pct")
    threshold = min_change_pct / 100.0
    return Condition(
        f"漲幅 > {_num(min_change_pct)}%", change > threshold, FRACTION, change, "漲幅", threshold, "門檻"
    )


def _positive_momentum(market: MarketDataMatrix) -> Condition:
    momentum = matrix_feature(market, "momentum_20d")
    return Condition("20 日動量 > 0", momentum > 0, FRACTION, momentum, "20 日動量", 0.0, "門檻")


def _rsi_below(market: MarketDataMatrix, maximum: float) -> Condition:
    rsi = matrix_feature(market, "rsi_14")
    return Condition(f"RSI14 < {_num(maximum)}", rsi < maximum, NUMBER, rsi, "RSI14", maximum, "上限")


def _ma_above(market: MarketDataMatrix, fast: str, slow: str) -> Condition:
    left, right = matrix_feature(market, fast), matrix_feature(market, slow)
    fast_label, slow_label = fast.upper(), slow.upper()
    return _above(f"{fast_label} > {slow_label}", left, right, fast_label, slow_label)


def _close_above_ma(market: MarketDataMatrix, name: str) -> Condition:
    label = name.upper()
    return _above(f"收盤 > {label}", market.close, matrix_feature(market, name), "收盤", label)


def _liquidity(market: MarketDataMatrix, params: dict, module: ModuleType) -> list[Condition]:
    """The two parts of the strategy module's _liquid, each present only when its minimum is."""
    conditions = []
    min_amount = float(params.get("min_amount", 100_000_000.0))
    if min_amount > 0:
        amount = market.field("amount")
        conditions.append(
            Condition(
                f"成交額 ≥ {_amount(min_amount)}", amount >= min_amount, AMOUNT, amount, "成交額",
                min_amount, "門檻",
            )
        )
    min_volume = float(params.get("min_volume", 0.0))
    if min_volume > 0:
        shares = module._traded_volume(market)
        conditions.append(
            Condition(
                f"成交量 ≥ {_num(min_volume)} 股", shares >= min_volume, SHARES, shares, "成交量",
                min_volume, "門檻",
            )
        )
    return conditions


def _bollinger_squeeze(market: MarketDataMatrix, params: dict, _module: ModuleType) -> list[Condition]:
    close_valid = np.isfinite(market.close)
    width = matrix_feature(market, "boll_width")
    lookback = int(params.get("squeeze_lookback", 80))
    percentile = float(params.get("squeeze_percentile", 0.20))
    threshold = valid_rolling_quantile(width, close_valid, lookback, percentile)
    previous_width, previous_threshold = shift(width, 1), shift(threshold, 1)
    upper = matrix_feature(market, "boll_upper")
    breakout = market.close > upper
    window = int(params.get("first_breakout_window", 5))
    prior_breakouts = valid_rolling_sum(
        shift(breakout.astype(np.float32), 1, close_valid), close_valid, window
    )
    volume_valid = np.isfinite(market.close) & np.isfinite(market.volume)
    vol_ma = valid_rolling_mean(market.volume, volume_valid, 20)
    vol_ratio_min = float(params.get("vol_ratio_min", 1.5))
    close_position = matrix_feature(market, "close_position")
    position_min = float(params.get("close_position_min", 0.7))
    return [
        Condition(
            f"前一根帶寬收斂 ({lookback} 日 {_pct(percentile)} 分位內)",
            previous_width <= previous_threshold, FRACTION, previous_width, "前一根帶寬",
            previous_threshold, "分位門檻",
        ),
        _above("收盤 > 布林上軌", market.close, upper, "收盤", "上軌"),
        Condition(
            f"前 {window} 根沒收在上軌之上", prior_breakouts == 0.0, NUMBER, prior_breakouts,
            "收在上軌之上的根數", 0.0, "門檻",
        ),
        Condition(
            f"量 ≥ 20 日均量 × {_num(vol_ratio_min)}", market.volume >= vol_ma * vol_ratio_min, RATIO,
            _ratio(market.volume, vol_ma), "量 / 20 日均量", vol_ratio_min, "門檻",
        ),
        Condition(
            f"收盤在 K 棒 {_pct(position_min)} 以上", close_position >= position_min, FRACTION,
            close_position, "收盤位置", position_min, "門檻",
        ),
        _close_above_open(market),
        _close_above_prev_high(market),
        _above("收盤 > 前日收盤", market.close, shift(market.close, 1), "收盤", "前日收盤"),
    ]


def _boll_breakout(market: MarketDataMatrix, params: dict, _module: ModuleType) -> list[Condition]:
    conditions = []
    if params.get("require_boll_breakout", True):
        upper = matrix_feature(market, "boll_upper")
        conditions.append(_above("收盤 > 布林上軌", market.close, upper, "收盤", "上軌"))
    if params.get("use_volume_filter", True):
        conditions.append(_vol_ratio_at_least(market, float(params.get("vol_ratio_min", 1.5))))
    return conditions


def _bottom_reversal(market: MarketDataMatrix, params: dict, _module: ModuleType) -> list[Condition]:
    close_valid = np.isfinite(market.close)
    high_20 = valid_rolling_max(market.high, close_valid, 20)
    drawdown = (high_20 - market.close) / high_20
    min_drawdown = float(params.get("min_drawdown", 0.15))

    down_bar = shift((market.close < shift(market.close, 1)).astype(np.float32), 1, close_valid)
    min_down = int(params.get("min_down_days", 3))
    consecutive_down = valid_rolling_sum(down_bar, close_valid, min_down) >= float(min_down)
    fast_drop_min = float(params.get("fast_drop_5d", 0.08))
    fast_drop = (shift(market.close, 5) - market.close) / shift(market.close, 5) >= fast_drop_min

    stop_open = shift(market.open, 1)
    stop_high = shift(market.high, 1)
    stop_low = shift(market.low, 1)
    stop_close = shift(market.close, 1)
    stop_volume = shift(market.volume, 1, close_valid)
    stop_range = stop_high - stop_low
    volume_valid = close_valid & np.isfinite(market.volume)
    prior_average_volume = shift(valid_rolling_mean(market.volume, volume_valid, 5), 2, close_valid)
    climax_ratio = float(params.get("stop_bar_vol_ratio", 2.0))

    safe_range = np.where(stop_range > 0, stop_range, np.nan)
    body = np.abs(stop_close - stop_open)
    lower_wick = np.minimum(stop_open, stop_close) - stop_low
    stabilising_shape = (
        (lower_wick / safe_range >= 0.5)
        | (body / safe_range <= 0.1)
        | ((stop_close > stop_open) & ((stop_close - stop_low) / safe_range >= 0.7))
    )
    tolerance = float(params.get("near_low_tolerance", 0.03))
    near_low_limit = shift(valid_rolling_min(market.low, close_valid, 20), 1) * (1.0 + tolerance)
    return [
        Condition(
            f"距 20 日高點回落 ≥ {_pct(min_drawdown)}", drawdown >= min_drawdown, FRACTION, drawdown,
            "回落幅度", min_drawdown, "門檻",
        ),
        Condition(
            f"前 {min_down} 日連續收跌, 或 5 日跌幅 ≥ {_pct(fast_drop_min)}",
            consecutive_down | fast_drop,
        ),
        Condition(
            f"前一根量 ≥ 再前 5 日均量 × {_num(climax_ratio)}",
            stop_volume >= prior_average_volume * climax_ratio, RATIO,
            _ratio(stop_volume, prior_average_volume), "前一根量 / 5 日均量", climax_ratio, "門檻",
        ),
        Condition("前一根是止跌 K (長下影、十字或收在高檔)", stabilising_shape),
        Condition(
            f"前一根低點在 20 日低點 {_pct(tolerance)} 內", stop_low <= near_low_limit, PRICE,
            stop_low, "前一根低點", near_low_limit, f"20 日低點 × {_num(1.0 + tolerance)}",
        ),
        _above("收盤 > 前日收盤", market.close, stop_close, "收盤", "前日收盤"),
        _above("收盤 > 前日高點", market.close, stop_high, "收盤", "前日高點"),
    ]


def _bullish_alignment(market: MarketDataMatrix, params: dict, _module: ModuleType) -> list[Condition]:
    conditions = []
    if params.get("require_ma_alignment", True):
        conditions += [
            _ma_above(market, "ma5", "ma10"),
            _ma_above(market, "ma10", "ma20"),
            _ma_above(market, "ma20", "ma60"),
        ]
    if params.get("require_positive_momentum", True):
        conditions.append(_positive_momentum(market))
    return conditions


def _consolidation_breakout(
    market: MarketDataMatrix, params: dict, _module: ModuleType
) -> list[Condition]:
    base_window = int(params.get("base_window", 20))
    low_60 = matrix_feature(market, "low_60d")
    above_low = (market.close - low_60) / low_60
    zone_max = float(params.get("bottom_zone_max", 0.45))

    close_valid = np.isfinite(market.close)
    base_high = shift(valid_rolling_max(market.high, close_valid, base_window), 1)
    base_low = shift(valid_rolling_min(market.low, close_valid, base_window), 1)
    base_range = base_high / base_low - 1.0
    range_max = float(params.get("range_max", 0.30))

    volume_valid = np.isfinite(market.close) & np.isfinite(market.volume)
    base_volume = shift(valid_rolling_mean(market.volume, volume_valid, base_window), 1)
    prior_volume = shift(base_volume, base_window)
    contraction_max = float(params.get("volume_contraction_max", 0.9))

    ma20 = matrix_feature(market, "ma20")
    ma60 = matrix_feature(market, "ma60")
    ma20_floor = shift(ma20, 5) * 0.995
    ma60_floor = shift(ma60, 5) * 0.97
    breakout_ratio = float(params.get("breakout_vol_ratio", 1.2))
    return [
        Condition(
            f"距 60 日低點 0 到 {_pct(zone_max)}", (above_low >= 0.0) & (above_low <= zone_max),
            FRACTION, above_low, "距 60 日低點", zone_max, "上限",
        ),
        Condition(
            f"前 {base_window} 根振幅 ≤ {_pct(range_max)}", base_range <= range_max, FRACTION,
            base_range, "振幅", range_max, "上限",
        ),
        Condition(
            f"前 {base_window} 根均量 ≤ 再前 {base_window} 根 × {_num(contraction_max)}",
            base_volume <= prior_volume * contraction_max, RATIO, _ratio(base_volume, prior_volume),
            "量縮比", contraction_max, "上限",
        ),
        _above("收盤 > MA20", market.close, ma20, "收盤", "MA20"),
        Condition(
            "MA20 ≥ 5 根前 × 0.995", ma20 >= ma20_floor, PRICE, ma20, "MA20", ma20_floor,
            "5 根前 × 0.995",
        ),
        Condition(
            "MA60 ≥ 5 根前 × 0.97", ma60 >= ma60_floor, PRICE, ma60, "MA60", ma60_floor,
            "5 根前 × 0.97",
        ),
        _above(f"收盤 > 前 {base_window} 根高點", market.close, base_high, "收盤", "區間高點"),
        Condition(
            f"量 ≥ 前 {base_window} 根均量 × {_num(breakout_ratio)}",
            market.volume >= base_volume * breakout_ratio, RATIO, _ratio(market.volume, base_volume),
            "量 / 區間均量", breakout_ratio, "門檻",
        ),
        _close_above_open(market),
        _close_above_prev_high(market),
    ]


def _high_turnover_surge(market: MarketDataMatrix, params: dict, module: ModuleType) -> list[Condition]:
    conditions = []
    if params.get("use_turnover_filter", True):
        turnover = matrix_feature(market, "turnover_rate")
        minimum = float(params.get("min_turnover", module.DEFAULT_MIN_TURNOVER))
        conditions.append(
            Condition(
                f"換手率 > {_num(minimum)}%", turnover > minimum, PERCENT, turnover, "換手率", minimum,
                "門檻",
            )
        )
    if params.get("use_change_filter", True):
        conditions.append(_change_above(market, float(params.get("min_change", 3.0))))
    return conditions


def _lorentzian_knn(market: MarketDataMatrix, params: dict, module: ModuleType) -> list[Condition]:
    session_span = module.MATRIX_STRATEGY.required_warmup_bars(params)
    prediction = module._knn_prediction(market, params, session_span)
    min_prediction = float(params.get("min_prediction", 1.0))
    ma20 = matrix_feature(market, "ma20")
    conditions = [
        Condition(
            f"KNN 看多分數 ≥ {_num(min_prediction)}", prediction >= min_prediction, NUMBER, prediction,
            "看多分數", min_prediction, "門檻",
        ),
        _above("收盤 > MA20", market.close, ma20, "收盤", "MA20"),
    ]
    if params.get("use_volatility_filter", True):
        atr_pct = matrix_feature(market, "atr_pct")
        lookback = module._ATR_LOOKBACK
        conditions.append(
            Condition(
                f"ATR% 高於 {lookback} 根前", atr_pct > shift(atr_pct, lookback), FRACTION, atr_pct,
                "ATR%", shift(atr_pct, lookback), f"{lookback} 根前",
            )
        )
    if params.get("use_regime_filter", True):
        floor = shift(ma20, 5) * 0.999
        conditions.append(
            Condition("MA20 ≥ 5 根前 × 0.999", ma20 >= floor, PRICE, ma20, "MA20", floor, "5 根前 × 0.999")
        )
    return conditions


def _low_volatility_leader(
    market: MarketDataMatrix, params: dict, _module: ModuleType
) -> list[Condition]:
    conditions = []
    if params.get("require_positive_momentum", True):
        conditions.append(_positive_momentum(market))
    if params.get("use_volatility_filter", True):
        volatility = matrix_feature(market, "annual_vol_20d")
        maximum = float(params.get("vol_max", 0.30))
        conditions.append(
            Condition(
                f"年化波動 < {_pct(maximum)}", volatility < maximum, FRACTION, volatility, "年化波動",
                maximum, "上限",
            )
        )
    if params.get("require_above_ma20", True):
        conditions.append(_close_above_ma(market, "ma20"))
    return conditions


def _macd_golden(market: MarketDataMatrix, params: dict, _module: ModuleType) -> list[Condition]:
    conditions = []
    if params.get("require_macd_golden", True):
        dif = matrix_feature(market, "macd_dif")
        dea = matrix_feature(market, "macd_dea")
        conditions.append(Condition("MACD 當日金叉", cross_above(dif, dea, market.close)))
    if params.get("use_volume_filter", True):
        conditions.append(_vol_ratio_at_least(market, float(params.get("vol_ratio_min", 1.5))))
    return conditions


def _ma_golden_cross(market: MarketDataMatrix, params: dict, _module: ModuleType) -> list[Condition]:
    conditions = []
    if params.get("require_ma_golden", True):
        ma5 = matrix_feature(market, "ma5")
        ma20 = matrix_feature(market, "ma20")
        conditions.append(Condition("當日 MA5 上穿 MA20", cross_above(ma5, ma20, market.close)))
    if params.get("use_volume_filter", True):
        conditions.append(_vol_ratio_at_least(market, float(params.get("vol_ratio_min", 1.2))))
    if params.get("require_above_ma60", True):
        conditions.append(_close_above_ma(market, "ma60"))
    return conditions


def _n_day_low_reversal(market: MarketDataMatrix, params: dict, _module: ModuleType) -> list[Condition]:
    conditions = []
    if params.get("require_n_day_low", True):
        close_valid = np.isfinite(market.close)
        prior_low = shift(valid_rolling_min(market.low, close_valid, 60), 1)
        conditions += [
            Condition(
                "盤中跌破前 60 日低點", market.low < prior_low, PRICE, market.low, "最低",
                prior_low, "前 60 日低點",
            ),
            _above("收盤站回前 60 日低點", market.close, prior_low, "收盤", "前 60 日低點"),
        ]
    if params.get("require_bullish_candle", True):
        conditions.append(_close_above_open(market))
    if params.get("use_volume_filter", True):
        conditions.append(_vol_ratio_at_least(market, float(params.get("vol_ratio_min", 1.5))))
    return conditions


def _oversold_bounce(market: MarketDataMatrix, params: dict, _module: ModuleType) -> list[Condition]:
    conditions = []
    if params.get("use_rsi_filter", True):
        conditions.append(_rsi_below(market, float(params.get("rsi_max", 30.0))))
    if params.get("require_bullish_candle", True):
        conditions.append(_close_above_open(market))
    if params.get("use_volume_filter", True):
        conditions.append(_vol_ratio_at_least(market, float(params.get("vol_ratio_min", 1.2))))
    return conditions


def _oversold_reversal(market: MarketDataMatrix, params: dict, _module: ModuleType) -> list[Condition]:
    conditions = []
    if params.get("use_rsi_filter", True):
        conditions.append(_rsi_below(market, float(params.get("rsi_max", 30.0))))
    if params.get("use_change_filter", True):
        conditions.append(_change_above(market, float(params.get("min_change", 1.0))))
    if params.get("require_above_ma5", True):
        conditions.append(_close_above_ma(market, "ma5"))
    return conditions


def _near_ma20(market: MarketDataMatrix, proximity: float, label: str) -> Condition:
    ma20 = matrix_feature(market, "ma20")
    mask = (market.close > ma20 * (1.0 - proximity)) & (market.close < ma20 * (1.0 + proximity))
    return Condition(label, mask, PRICE, market.close, "收盤", ma20, "MA20")


def _pullback_ma20_bounce(
    market: MarketDataMatrix, params: dict, _module: ModuleType
) -> list[Condition]:
    conditions = []
    if params.get("use_ma20_proximity", True):
        percent = float(params.get("ma_proximity", 2.0))
        conditions.append(_near_ma20(market, percent / 100.0, f"收盤在 MA20 ±{_num(percent)}% 內"))
    if params.get("require_ma_alignment", True):
        conditions += [_ma_above(market, "ma5", "ma20"), _ma_above(market, "ma20", "ma60")]
    if params.get("require_positive_change", True):
        change = matrix_feature(market, "change_pct")
        conditions.append(Condition("當日上漲", change > 0, FRACTION, change, "漲幅", 0.0, "門檻"))
    return conditions


def _pullback_resume(market: MarketDataMatrix, params: dict, module: ModuleType) -> list[Condition]:
    window = int(params.get("pullback_window", 10))
    ma5 = matrix_feature(market, "ma5")
    close_valid = np.isfinite(market.close)
    below_ma5 = shift((market.close < ma5).astype(np.float32), 1, close_valid)
    ma20 = matrix_feature(market, "ma20")
    volume_valid = np.isfinite(market.close) & np.isfinite(market.volume)
    pullback_volume = shift(valid_rolling_mean(market.volume, volume_valid, window), 1)
    prior_volume = shift(pullback_volume, window)
    dried_max = float(params.get("pullback_vol_ratio_max", 1.0))
    conditions = [
        Condition(f"前 {window} 根曾收在 MA5 之下", valid_rolling_sum(below_ma5, close_valid, window) > 0.0),
        Condition(
            f"前 {window} 根都收在 MA20 之上",
            shift(valid_rolling_min(market.close - ma20, close_valid, window), 1) >= 0.0,
        ),
        Condition(
            f"前 {window} 根均量 < 再前 {window} 根 × {_num(dried_max)}",
            pullback_volume < prior_volume * dried_max, RATIO, _ratio(pullback_volume, prior_volume),
            "量縮比", dried_max, "上限",
        ),
        Condition("當日收盤站回 MA5", cross_above(market.close, ma5, market.close)),
        Condition(
            f"量 > 前 {window} 根均量", market.volume > pullback_volume, RATIO,
            _ratio(market.volume, pullback_volume), "量 / 回檔均量", 1.0, "門檻",
        ),
        _ma_above(market, "ma20", "ma60"),
        _ma_above(market, "ma10", "ma20"),
        _close_above_open(market),
        *_liquidity(market, params, module),
    ]
    if params.get("require_break_prev_high", True):
        conditions.append(_close_above_prev_high(market))
    return conditions


def _pullback_to_support(market: MarketDataMatrix, params: dict, _module: ModuleType) -> list[Condition]:
    ma20 = matrix_feature(market, "ma20")
    conditions = [Condition("收盤 ≥ MA20", market.close >= ma20, PRICE, market.close, "收盤", ma20, "MA20")]
    if params.get("use_ma20_proximity", True):
        proximity = float(params.get("ma_proximity", 0.02))
        conditions.append(_near_ma20(market, proximity, f"收盤在 MA20 ±{_pct(proximity)} 內"))
    if params.get("use_volume_filter", True):
        ratio = matrix_feature(market, "vol_ratio_5d")
        maximum = float(params.get("vol_ratio_max", 0.8))
        conditions.append(
            Condition(f"量比 < {_num(maximum)}", ratio < maximum, RATIO, ratio, "量比", maximum, "上限")
        )
    if params.get("require_above_ma60", True):
        conditions.append(_close_above_ma(market, "ma60"))
    if params.get("require_positive_momentum", True):
        conditions.append(_positive_momentum(market))
    return conditions


def _strong_open(market: MarketDataMatrix, params: dict, _module: ModuleType) -> list[Condition]:
    conditions = []
    if params.get("use_open_gap_filter", True):
        gap_pct = float(params.get("min_open_gap", 3.0))
        previous_close = shift(market.close, 1)
        conditions.append(
            Condition(
                f"開盤高於前日收盤 {_num(gap_pct)}% 以上",
                market.open > previous_close * (1.0 + gap_pct / 100.0), FRACTION,
                _ratio(market.open, previous_close) - 1.0, "開盤漲幅", gap_pct / 100.0, "門檻",
            )
        )
    if params.get("require_close_above_open", True):
        conditions.append(_close_above_open(market))
    if params.get("use_change_filter", True):
        conditions.append(_change_above(market, float(params.get("min_change", 3.0))))
    return conditions


def _swing_trend_confirmation(
    market: MarketDataMatrix, params: dict, module: ModuleType
) -> list[Condition]:
    radius = int(params.get("swing_radius", 2))
    last_high, prev_high = module._confirmed_swings(market.high, radius, peak=True)
    last_low, prev_low = module._confirmed_swings(market.low, radius, peak=False)
    ma20 = matrix_feature(market, "ma20")
    slope_bars = int(params.get("ma20_slope_bars", 5))
    structure = [
        _above("最近波峰高於前一個波峰", last_high, prev_high, "最近波峰", "前一個波峰"),
        _above("最近波谷高於前一個波谷", last_low, prev_low, "最近波谷", "前一個波谷"),
        _above("收盤 > MA20", market.close, ma20, "收盤", "MA20"),
        _above(f"MA20 高於 {slope_bars} 根前", ma20, shift(ma20, slope_bars), "MA20", f"{slope_bars} 根前"),
    ]
    if params.get("require_ma_alignment", True):
        structure += [_ma_above(market, "ma5", "ma10"), _ma_above(market, "ma10", "ma20")]
    conditions = [*structure, *_liquidity(market, params, module)]
    if params.get("edge_triggered", True):
        holds = np.logical_and.reduce([condition.mask for condition in structure])
        previous = shift(holds.astype(np.float32), 1, np.isfinite(market.close))
        conditions.append(Condition("前一日波段結構未成立 (今天剛轉強)", previous == 0.0))
    return conditions


def _trend_breakout(market: MarketDataMatrix, params: dict, _module: ModuleType) -> list[Condition]:
    conditions = []
    if params.get("require_above_ma60", True):
        conditions.append(_close_above_ma(market, "ma60"))
    if params.get("require_n_day_high", True):
        high_60 = matrix_feature(market, "high_60d")
        conditions.append(
            Condition(
                "收盤創 60 日新高", market.close >= high_60, PRICE, market.close, "收盤", high_60,
                "60 日高點",
            )
        )
    if params.get("use_volume_filter", True):
        conditions.append(_vol_ratio_at_least(market, float(params.get("vol_ratio_min", 2.0))))
    return conditions


def _volume_price_surge(market: MarketDataMatrix, params: dict, _module: ModuleType) -> list[Condition]:
    conditions = []
    if params.get("require_ma20_breakout", True):
        ma20 = matrix_feature(market, "ma20")
        conditions.append(Condition("當日收盤站上 MA20", cross_above(market.close, ma20, market.close)))
    if params.get("use_volume_filter", True):
        conditions.append(_vol_ratio_at_least(market, float(params.get("vol_ratio_min", 2.0))))
    if params.get("require_bullish_candle", True):
        conditions.append(_close_above_open(market))
    return conditions


Decomposer = Callable[[MarketDataMatrix, dict, ModuleType], list[Condition]]

# Each list follows the order the strategy file checks its conditions in.
DECOMPOSERS: dict[str, Decomposer] = {
    "bollinger_squeeze": _bollinger_squeeze,
    "boll_breakout": _boll_breakout,
    "bottom_reversal": _bottom_reversal,
    "bullish_alignment": _bullish_alignment,
    "consolidation_breakout": _consolidation_breakout,
    "high_turnover_surge": _high_turnover_surge,
    "lorentzian_knn": _lorentzian_knn,
    "low_volatility_leader": _low_volatility_leader,
    "macd_golden": _macd_golden,
    "ma_golden_cross": _ma_golden_cross,
    "n_day_low_reversal": _n_day_low_reversal,
    "oversold_bounce": _oversold_bounce,
    "oversold_reversal": _oversold_reversal,
    "pullback_ma20_bounce": _pullback_ma20_bounce,
    "pullback_resume": _pullback_resume,
    "pullback_to_support": _pullback_to_support,
    "strong_open": _strong_open,
    "swing_trend_confirmation": _swing_trend_confirmation,
    "trend_breakout": _trend_breakout,
    "volume_price_surge": _volume_price_surge,
}


def strategy_conditions(
    strategy_id: str, matrix_strategy: Any, market: MarketDataMatrix, params: dict
) -> list[Condition]:
    """The entry conditions of a built-in strategy on ``market``, in the strategy's own order.

    Helpers come from ``matrix_strategy``'s module; KeyError for a strategy without a decomposition.
    """
    decompose = DECOMPOSERS[strategy_id]
    with _activate_valid_bar_index(market.valid_bars):
        return decompose(market, params, _strategy_module(strategy_id, matrix_strategy))


def strategy_entry(
    strategy_id: str,
    matrix_strategy: Any,
    market: MarketDataMatrix,
    params: dict,
    conditions: list[Condition],
) -> np.ndarray:
    """``compute_signals``' entry; helper results the conditions already hold are not recomputed."""
    compute = type(matrix_strategy).compute_signals
    reused = _REUSED_HELPERS.get(strategy_id)
    if reused is not None:
        name, index = reused
        compute = _with_global(
            compute, name, _reuse(compute.__globals__[name], market, params, conditions[index].value)
        )
    with _activate_valid_bar_index(market.valid_bars):
        return np.asarray(compute(matrix_strategy, market, params).entry) != 0


# Strategy helper whose result a condition carries as its value: (helper name, condition index).
_REUSED_HELPERS: dict[str, tuple[str, int]] = {"lorentzian_knn": ("_knn_prediction", 0)}


def _reuse(helper: Callable, market: MarketDataMatrix, params: dict, result: np.ndarray) -> Callable:
    def call(called_market, called_params, *args):
        if called_market is market and called_params is params:
            return result
        return helper(called_market, called_params, *args)

    return call


def _with_global(function: Callable, name: str, value: Any) -> Callable:
    """A copy of ``function`` that sees ``value`` as its global ``name``; the module is untouched."""
    copy = FunctionType(
        function.__code__, {**function.__globals__, name: value}, function.__name__,
        function.__defaults__, function.__closure__,
    )
    copy.__kwdefaults__ = function.__kwdefaults__
    return copy


def _strategy_module(strategy_id: str, matrix_strategy: Any) -> ModuleType:
    module = inspect.getmodule(type(matrix_strategy))
    if module is None:
        raise KeyError(f"module of strategy {strategy_id} is not loaded")
    return module


@dataclass(frozen=True)
class FunnelCounts:
    """remaining[i] passes conditions 0..i; only_missing[i] passes all but condition i.

    disjoint_pairs holds (i, k), i < k, that each pass somewhere but never together.
    """

    universe: int
    alone: list[int]
    remaining: list[int]
    only_missing: list[np.ndarray]
    passed: np.ndarray
    disjoint_pairs: list[tuple[int, int]]


def count_funnel(rows: list[np.ndarray], universe: np.ndarray) -> FunnelCounts:
    """``rows``: each condition's boolean row on the session; ``universe``: symbols in scope."""
    universe = np.asarray(universe, dtype=bool)
    passes = [np.asarray(row, dtype=bool) & universe for row in rows]
    alone = [int(row.sum()) for row in passes]
    remaining: list[int] = []
    running = universe.copy()
    for row in passes:
        running &= row
        remaining.append(int(running.sum()))
    only_missing = []
    for index in range(len(passes)):
        others = universe.copy()
        for other_index, row in enumerate(passes):
            if other_index != index:
                others &= row
        only_missing.append(np.flatnonzero(others & ~passes[index]))
    disjoint = [
        (first, second)
        for first in range(len(passes))
        for second in range(first + 1, len(passes))
        if alone[first] and alone[second] and not (passes[first] & passes[second]).any()
    ]
    return FunnelCounts(
        universe=int(universe.sum()),
        alone=alone,
        remaining=remaining,
        only_missing=only_missing,
        passed=running,
        disjoint_pairs=disjoint,
    )
