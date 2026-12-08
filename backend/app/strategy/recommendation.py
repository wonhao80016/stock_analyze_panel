"""Built-in strategies the panel advises against, with the reason shown to the user.

Kept outside the strategy files so that marking a strategy leaves its version, and with it
the pick history recorded under that version, unchanged.
"""
from __future__ import annotations

_LAGS_UNIVERSE = "2025～2026 回測中，訊號後 5 日與 20 日報酬都落後同期成交額 2000 萬以上股票的等權平均"
_HIGH_TURNOVER = (
    "持有期短、周轉過高；放寬停損、延長持有、提高成交額門檻並加上大盤濾網後，"
    "2026 年每筆平均淨報酬仍為負。"
)

NOT_RECOMMENDED: dict[str, str] = {
    "ma_golden_cross": f"{_LAGS_UNIVERSE}。",
    "volume_price_surge": f"{_LAGS_UNIVERSE}。",
    "n_day_low_reversal": f"{_LAGS_UNIVERSE}。",
    "oversold_bounce": f"{_LAGS_UNIVERSE}；2025 年的獲利集中在 4 月崩跌後的反彈，2026 年每筆平均轉為虧損。",
    "pullback_ma20_bounce": _HIGH_TURNOVER,
    "pullback_to_support": _HIGH_TURNOVER,
}


def not_recommended(strategy_id: str) -> dict | None:
    reason = NOT_RECOMMENDED.get(strategy_id)
    return {"reason": reason} if reason else None
