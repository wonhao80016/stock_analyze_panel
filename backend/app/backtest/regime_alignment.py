from __future__ import annotations

from bisect import bisect_left
from collections.abc import Mapping, Sequence
from datetime import date
from typing import Any

import numpy as np

RegimePoint = tuple[str, float]


def _date_text(value: object) -> str:
    return str(value)[:10]


def _normalize_regime_point(value: Any) -> RegimePoint:
    if isinstance(value, Mapping):
        state = str(value.get("state", ""))
        score = float(value.get("score", 0) or 0)
        return state, score
    if isinstance(value, (tuple, list)) and len(value) >= 2:
        return str(value[0]), float(value[1] or 0)
    raise ValueError("市场环境数据格式无效")


def clamp_formal_start_for_regime(
    labels: Sequence[str],
    required_start: date | None,
    regime_filter: Mapping[str, Any] | None,
) -> date | None:
    """正式首日无前驱交易日时, 把首日让渡为预热, 返回顺延后的正式起点。

    触发条件: 环境过滤实际启用, 且面板首日 >= 正式起点 (数据边界即正式起点,
    典型如「全部」范围从本地数据第一天开始)。此时首日的 T-1 环境所需的
    上一交易日不在面板内, fail-closed 校验会直接拒绝; 把首日降级为预热、
    正式起点顺延到第二个交易日, 首日环境即成为次日的 T-1。
    其余情况 (有预热日 / 过滤未启用 / 标签不足两天) 原样返回 required_start,
    无法顺延时由后续校验给出明确报错。
    """
    if not regime_filter or required_start is None:
        return required_start
    has_states = bool(regime_filter.get("states") or [])
    has_score = regime_filter.get("min_score") is not None
    if not (has_states or has_score):
        return required_start
    if len(labels) < 2:
        return required_start
    if _date_text(labels[0]) < str(required_start):
        return required_start
    try:
        return date.fromisoformat(_date_text(labels[1]))
    except ValueError:
        return required_start


def align_regime_t_minus_one(
    labels: Sequence[str],
    regime_by_date: Mapping[object, Any],
    required_start: date | None,
    required_end: date | None,
) -> list[RegimePoint | None]:
    """Align each label with the regime of the market session before it, without any I/O.

    The market calendar is the union of the labels and the regime dates, so labels that
    skip sessions (a universe without rows on some days) still read the true T-1.
    """
    regime_map = {
        _date_text(key): _normalize_regime_point(value)
        for key, value in regime_by_date.items()
    }
    if not regime_map:
        raise ValueError(
            "大盤資料為空：沒有加權指數 MA60 狀態。請在設定頁執行「更新到最新」補抓加權指數，"
            "或關閉大盤濾網後再回測。"
        )

    aligned: list[RegimePoint | None] = [None] * len(labels)
    required_start_text = str(required_start) if required_start is not None else None
    required_end_text = str(required_end) if required_end is not None else None
    missing_dates: list[str] = []
    if labels and required_start_text is not None:
        first_label = _date_text(labels[0])
        if first_label >= required_start_text and (
            required_end_text is None or first_label <= required_end_text
        ):
            raise ValueError(
                f"大盤濾網需要前一交易日的大盤狀態，但回測首日 {first_label} 之前沒有行情資料。"
                "請把開始日期往後調，或關閉大盤濾網。"
            )
    calendar = sorted(set(regime_map) | {_date_text(label) for label in labels})
    for index in range(1, len(labels)):
        current_label = _date_text(labels[index])
        previous_label = calendar[bisect_left(calendar, current_label) - 1]
        point = regime_map.get(previous_label)
        if point is not None:
            aligned[index] = point
            continue
        required = (
            (required_start_text is None or current_label >= required_start_text)
            and (required_end_text is None or current_label <= required_end_text)
        )
        if required:
            missing_dates.append(previous_label)

    if missing_dates:
        first_missing = missing_dates[0]
        suffix = f" 等 {len(missing_dates)} 天" if len(missing_dates) > 1 else ""
        raise ValueError(
            f"大盤資料不足：缺少 {first_missing}{suffix} 的大盤狀態（加權指數 MA60），"
            f"目前涵蓋 {min(regime_map)}～{max(regime_map)}。請在設定頁執行「更新到最新」"
            "補抓加權指數、把開始日期調晚，或關閉大盤濾網。"
        )
    return aligned


def build_regime_filter_mask(
    labels: Sequence[str],
    regime_filter: Mapping[str, Any] | None,
    regime_by_date: Mapping[object, Any],
    *,
    required_start: date | None = None,
    required_end: date | None = None,
) -> np.ndarray | None:
    """Build a T-1 regime filter mask from caller-supplied regime data.

    States are matched exactly against the labels stored in the regime
    history (``bull`` / ``bear`` from the TAIEX MA60 builder).
    """
    if not regime_filter:
        return None
    allowed_states = {
        str(state)
        for state in (regime_filter.get("states") or [])
    }
    min_score = regime_filter.get("min_score")
    if not allowed_states and min_score is None:
        return None

    aligned = align_regime_t_minus_one(
        labels,
        regime_by_date,
        required_start,
        required_end,
    )
    mask = np.ones(len(labels), dtype=bool)
    for index, point in enumerate(aligned):
        if point is None:
            continue
        state, score = point
        mask[index] = (
            (not allowed_states or state in allowed_states)
            and (min_score is None or score >= float(min_score))
        )
    return mask
