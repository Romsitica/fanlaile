"""阶段 8 AI：销量预测与备货建议。

算法（本地可解释的时间序列）：
- 取本店近 28 天已结算/已评价订单的菜品日销量；
- 按星期几分组求均值作为「星期因子」，与近 7 天日均做加权融合（0.65 / 0.35），
  预测未来 7 天每日销量；
- 建议备货量 = 预测 7 天总销量 − 当前库存 + 10% 安全库存（不足 0 取 0）；
- 给出趋势（近 7 天对比前 7 天）、峰值日与可读的备货理由。
"""
from datetime import datetime, timedelta
from math import ceil

from django.db.models import Sum
from django.db.models.functions import TruncDate

from .auth import api, ok
from .catalog import _shop_of
from .models import Dish, Order, OrderItem

REVENUE_STATUSES = (Order.STATUS_SETTLED, Order.STATUS_REVIEWED)
HISTORY_DAYS = 28
FORECAST_DAYS = 7
SAFETY_RATE = 0.1
WEEKDAY_WEIGHT = 0.65


def _predict_dish(hist, days, today, stock):
    total = sum(hist)
    last7 = sum(hist[-7:])
    prev7 = sum(hist[-14:-7])
    weekday_values = {w: [] for w in range(7)}
    for index, qty in enumerate(hist):
        weekday_values[days[index].weekday()].append(qty)
    weekday_mean = {
        w: (sum(values) / len(values) if values else None) for w, values in weekday_values.items()
    }
    level7 = last7 / 7.0

    predictions = []
    for offset in range(1, FORECAST_DAYS + 1):
        target = today + timedelta(days=offset)
        weekday_avg = weekday_mean.get(target.weekday())
        if total == 0:
            pred = 0.0
        elif weekday_avg is None:
            pred = level7
        else:
            pred = WEEKDAY_WEIGHT * weekday_avg + (1 - WEEKDAY_WEIGHT) * level7
        predictions.append({"date": target.strftime("%Y-%m-%d"), "qty": max(0, int(round(pred)))})
    predicted7 = sum(p["qty"] for p in predictions)
    peak = max(predictions, key=lambda p: (p["qty"], p["date"])) if predictions else {"date": "", "qty": 0}

    if prev7 == 0:
        if last7 > 0:
            trend, trend_text = "up", "新品起量"
        else:
            trend, trend_text = "flat", "平稳"
    else:
        change = (last7 - prev7) / prev7
        pct = round(abs(change) * 100)
        if change >= 0.15:
            trend, trend_text = "up", f"上升 {pct}%"
        elif change <= -0.15:
            trend, trend_text = "down", f"下降 {pct}%"
        else:
            trend, trend_text = "flat", "平稳"

    safety = ceil(predicted7 * SAFETY_RATE) if predicted7 > 0 else 0
    suggested = max(0, predicted7 - stock + safety)

    if total == 0:
        reason = "近 28 天暂无销量，建议按现有库存少量备货"
    elif suggested == 0:
        reason = f"当前库存 {stock} 份，可覆盖未来 7 天预测销量（{predicted7} 份）"
    elif trend == "up":
        reason = f"近 7 天销量{trend_text}，建议提前备货 {suggested} 份（含 10% 安全库存）"
    elif stock < predicted7:
        reason = f"库存 {stock} 份低于未来 7 天预测销量 {predicted7} 份，建议补货 {suggested} 份"
    elif trend == "down":
        reason = f"销量呈下降趋势（{trend_text}），按需备货 {suggested} 份即可"
    else:
        reason = f"未来 7 天预计售出 {predicted7} 份，建议备货 {suggested} 份（含 10% 安全库存）"

    return {
        "avgDaily": round(total / HISTORY_DAYS, 1),
        "last7Days": last7,
        "prev7Days": prev7,
        "trend": trend,
        "trendText": trend_text,
        "predicted7Days": predicted7,
        "predictedDaily": predictions,
        "peakDate": peak["date"],
        "peakQty": peak["qty"],
        "suggestedPrep": suggested,
        "reason": reason,
    }


@api(methods=("GET",), auth=True, roles=("merchant",))
def merchant_forecast(request):
    """商家「智能备货」：各在售菜品的未来 7 天销量预测与建议备货量。"""
    shop = _shop_of(request, require_approved=False)
    now = datetime.now()
    today = now.date()
    start = today - timedelta(days=HISTORY_DAYS - 1)
    dishes = list(shop.dishes.filter(status=Dish.STATUS_ON).order_by("id"))
    range_info = {
        "from": start.strftime("%Y-%m-%d"),
        "to": today.strftime("%Y-%m-%d"),
        "days": HISTORY_DAYS,
    }
    if not dishes:
        return ok(
            forecast={
                "range": range_info,
                "generatedAt": now.strftime("%Y-%m-%d %H:%M:%S"),
                "restaurantName": shop.name,
                "dishes": [],
                "summary": {
                    "totalPredicted7Days": 0,
                    "totalSuggestedPrep": 0,
                    "restockCount": 0,
                    "risingCount": 0,
                    "text": "暂无在售菜品",
                },
            }
        )

    dish_by_id = {d.id: d for d in dishes}
    dish_by_name = {d.name: d for d in dishes}
    days = [start + timedelta(days=offset) for offset in range(HISTORY_DAYS)]
    day_index = {day: idx for idx, day in enumerate(days)}
    series = {d.id: [0] * HISTORY_DAYS for d in dishes}

    rows = (
        OrderItem.objects.filter(
            order__restaurant=shop,
            order__status__in=REVENUE_STATUSES,
            order__created_at__date__gte=start,
            order__created_at__date__lte=today,
        )
        .annotate(day=TruncDate("order__created_at"))
        .values("day", "dish_id", "dish_name")
        .annotate(qty=Sum("quantity"))
    )
    for row in rows:
        dish = dish_by_id.get(row["dish_id"])
        if dish is None and row["dish_id"] is None:
            dish = dish_by_name.get(row["dish_name"])
        idx = day_index.get(row["day"])
        if dish is not None and idx is not None:
            series[dish.id][idx] += row["qty"] or 0

    out = []
    for dish in dishes:
        hist = series[dish.id]
        result = _predict_dish(hist, days, today, dish.stock)
        history = [
            {"date": days[idx].strftime("%Y-%m-%d"), "qty": hist[idx]}
            for idx in range(HISTORY_DAYS - 14, HISTORY_DAYS)
        ]
        out.append(
            {
                "dishId": dish.id,
                "name": dish.name,
                "priceCents": dish.price_cents,
                "stock": dish.stock,
                "history": history,
                **result,
            }
        )

    out.sort(key=lambda item: (-item["predicted7Days"], -item["last7Days"], item["dishId"]))
    total_pred = sum(item["predicted7Days"] for item in out)
    total_prep = sum(item["suggestedPrep"] for item in out)
    restock_count = sum(1 for item in out if item["suggestedPrep"] > 0 and item["predicted7Days"] > 0)
    rising_count = sum(1 for item in out if item["trend"] == "up")
    if total_pred == 0:
        text = "近 28 天暂无销量数据，暂时无法给出预测，建议按日常经验少量备货"
    else:
        text = f"未来 7 天预计总销量 {total_pred} 份，{restock_count} 道菜建议提前备货，合计建议备货 {total_prep} 份"
    return ok(
        forecast={
            "range": range_info,
            "generatedAt": now.strftime("%Y-%m-%d %H:%M:%S"),
            "restaurantName": shop.name,
            "dishes": out,
            "summary": {
                "totalPredicted7Days": total_pred,
                "totalSuggestedPrep": total_prep,
                "restockCount": restock_count,
                "risingCount": rising_count,
                "text": text,
            },
        }
    )
