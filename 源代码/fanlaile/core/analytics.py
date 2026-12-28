"""阶段 7：三端统计报表。

统计口径（管理端 / 商家端一致）：
- 时间区间按订单创建日期（created_at 的日期部分）落在所选区间内；
- 只有已结算 / 已评价订单计入营收：销售额 = total_cents 汇总，
  平台抽成 = platform_fee_cents 汇总，商家收入 = merchant_income_cents 汇总；
- 时间默认近 7 天（含今天），支持 days=1..180 或 dateFrom/dateTo（YYYY-MM-DD）。
"""
from datetime import datetime, timedelta

from django.db.models import Avg, Count, Sum
from django.db.models.functions import TruncDate

from .auth import ApiError, api, ok, to_int
from .catalog import _shop_of
from .models import Order, OrderItem, Restaurant, Review, Rider, User

REVENUE_STATUSES = (Order.STATUS_SETTLED, Order.STATUS_REVIEWED)


def _parse_date(value, field):
    try:
        return datetime.strptime(value, "%Y-%m-%d").date()
    except (TypeError, ValueError):
        raise ApiError(f"参数 {field} 需为 YYYY-MM-DD 格式日期")


def _parse_range(request, allow_all=False):
    """解析统计时间段：returns (start, end, is_all)；all 仅食客端支持。"""
    today = datetime.now().date()
    if allow_all and str(request.GET.get("all", "")).lower() in ("1", "true", "yes"):
        return None, None, True
    raw_from = (request.GET.get("dateFrom") or "").strip()
    raw_to = (request.GET.get("dateTo") or "").strip()
    if raw_from or raw_to:
        start = _parse_date(raw_from, "dateFrom") if raw_from else today - timedelta(days=6)
        end = _parse_date(raw_to, "dateTo") if raw_to else today
        if start > end:
            raise ApiError("开始日期不能晚于结束日期")
        if (end - start).days > 364:
            raise ApiError("统计时间段不能超过 365 天")
        return start, end, False
    days = to_int(request.GET.get("days"), "days", default=7, minimum=1, maximum=180)
    return today - timedelta(days=days - 1), today, False


def _range_dict(start, end):
    if start is None or end is None:
        return {"from": "", "to": "", "days": 0}
    return {
        "from": start.strftime("%Y-%m-%d"),
        "to": end.strftime("%Y-%m-%d"),
        "days": (end - start).days + 1,
    }


def _days_between(start, end):
    return [start + timedelta(days=offset) for offset in range((end - start).days + 1)]


def _apply_range(qs, start, end, field="created_at"):
    if start is None or end is None:
        return qs
    return qs.filter(**{f"{field}__date__gte": start, f"{field}__date__lte": end})


# ---------------------------------------------------------------- 管理端
@api(methods=("GET",), auth=True, roles=("admin",))
def admin_stats(request):
    start, end, _ = _parse_range(request)
    revenue = _apply_range(
        Order.objects.filter(status__in=REVENUE_STATUSES), start, end
    )
    agg = revenue.aggregate(
        sales=Sum("total_cents"),
        platform_fee=Sum("platform_fee_cents"),
        merchant_income=Sum("merchant_income_cents"),
        order_count=Count("id"),
    )
    order_count = agg["order_count"] or 0
    sales_cents = agg["sales"] or 0

    by_day = {
        row["day"]: row
        for row in revenue.order_by()
        .annotate(day=TruncDate("created_at"))
        .values("day")
        .annotate(
            sales=Sum("total_cents"),
            platform_fee=Sum("platform_fee_cents"),
            order_count=Count("id"),
        )
    }
    trend = []
    for day in _days_between(start, end):
        row = by_day.get(day)
        trend.append(
            {
                "date": day.strftime("%Y-%m-%d"),
                "salesCents": (row["sales"] if row else 0) or 0,
                "platformFeeCents": (row["platform_fee"] if row else 0) or 0,
                "orderCount": (row["order_count"] if row else 0) or 0,
            }
        )

    top_rows = (
        revenue.order_by()
        .values("restaurant_id", "restaurant__name")
        .annotate(
            sales=Sum("total_cents"),
            platform_fee=Sum("platform_fee_cents"),
            merchant_income=Sum("merchant_income_cents"),
            order_count=Count("id"),
        )
        .order_by("-sales", "-order_count")[:10]
    )
    top_restaurants = [
        {
            "restaurantId": row["restaurant_id"],
            "name": row["restaurant__name"] or "",
            "salesCents": row["sales"] or 0,
            "platformFeeCents": row["platform_fee"] or 0,
            "merchantIncomeCents": row["merchant_income"] or 0,
            "orderCount": row["order_count"] or 0,
        }
        for row in top_rows
    ]

    rating = Review.objects.aggregate(avg=Avg("restaurant_rating"), cnt=Count("id"))
    return ok(
        stats={
            "range": _range_dict(start, end),
            "salesCents": sales_cents,
            "platformIncomeCents": agg["platform_fee"] or 0,
            "merchantIncomeCents": agg["merchant_income"] or 0,
            "orderCount": order_count,
            "avgOrderCents": round(sales_cents / order_count) if order_count else 0,
            "customerCount": User.objects.filter(role=User.ROLE_CUSTOMER).count(),
            "restaurantCount": Restaurant.objects.filter(
                status=Restaurant.STATUS_APPROVED
            ).count(),
            "riderCount": Rider.objects.filter(status=Rider.STATUS_APPROVED).count(),
            "avgRating": round(rating["avg"] or 0, 2),
            "reviewCount": rating["cnt"] or 0,
            "revenueTrend": trend,
            "topRestaurants": top_restaurants,
        }
    )


# ---------------------------------------------------------------- 商家端
@api(methods=("GET",), auth=True, roles=("merchant",))
def merchant_stats(request):
    shop = _shop_of(request, require_approved=False)
    start, end, _ = _parse_range(request)
    shop_orders = _apply_range(Order.objects.filter(restaurant=shop), start, end)
    revenue = shop_orders.filter(status__in=REVENUE_STATUSES)
    agg = revenue.aggregate(
        sales=Sum("total_cents"),
        merchant_income=Sum("merchant_income_cents"),
        platform_fee=Sum("platform_fee_cents"),
        order_count=Count("id"),
    )
    order_count = agg["order_count"] or 0
    sales_cents = agg["sales"] or 0

    by_day = {
        row["day"]: row
        for row in revenue.order_by()
        .annotate(day=TruncDate("created_at"))
        .values("day")
        .annotate(
            sales=Sum("total_cents"),
            merchant_income=Sum("merchant_income_cents"),
            order_count=Count("id"),
        )
    }
    trend = []
    for day in _days_between(start, end):
        row = by_day.get(day)
        trend.append(
            {
                "date": day.strftime("%Y-%m-%d"),
                "salesCents": (row["sales"] if row else 0) or 0,
                "merchantIncomeCents": (row["merchant_income"] if row else 0) or 0,
                "orderCount": (row["order_count"] if row else 0) or 0,
            }
        )

    dish_rows = (
        OrderItem.objects.filter(
            order__restaurant=shop, order__status__in=REVENUE_STATUSES
        )
    )
    if start is not None:
        dish_rows = dish_rows.filter(
            order__created_at__date__gte=start, order__created_at__date__lte=end
        )
    top_dishes = [
        {
            "dishName": row["dish_name"],
            "quantity": row["quantity"] or 0,
            "salesCents": row["sales"] or 0,
            "orderCount": row["order_count"] or 0,
        }
        for row in dish_rows.values("dish_name")
        .annotate(
            quantity=Sum("quantity"),
            sales=Sum("subtotal_cents"),
            order_count=Count("order_id", distinct=True),
        )
        .order_by("-quantity", "-sales")[:10]
    ]

    status_counts = []
    status_map = {
        row["status"]: row["count"]
        for row in shop_orders.order_by().values("status").annotate(count=Count("id"))
    }
    for value, label in Order.STATUS_TEXT.items():
        status_counts.append(
            {"status": value, "label": label, "count": status_map.get(value, 0)}
        )

    return ok(
        stats={
            "range": _range_dict(start, end),
            "restaurantName": shop.name,
            "salesCents": sales_cents,
            "merchantIncomeCents": agg["merchant_income"] or 0,
            "platformFeeCents": agg["platform_fee"] or 0,
            "orderCount": order_count,
            "avgOrderCents": round(sales_cents / order_count) if order_count else 0,
            "ratingAvg": round(shop.rating_avg or 0, 2),
            "ratingCount": shop.rating_count or 0,
            "revenueTrend": trend,
            "topDishes": top_dishes,
            "statusCounts": status_counts,
        }
    )


# ---------------------------------------------------------------- 食客端
@api(methods=("GET",), auth=True, roles=("customer",))
def order_stats(request):
    start, end, is_all = _parse_range(request, allow_all=True)
    mine = Order.objects.filter(user=request.user_obj)
    scoped = _apply_range(mine, start, end)
    revenue = scoped.filter(status__in=REVENUE_STATUSES)
    agg = revenue.aggregate(spent=Sum("total_cents"), done_count=Count("id"))
    done_count = agg["done_count"] or 0
    spent_cents = agg["spent"] or 0

    trend_start, trend_end = start, end
    if is_all:
        earliest = mine.order_by("created_at").values_list("created_at", flat=True).first()
        today = datetime.now().date()
        trend_end = today
        if earliest:
            floor = today - timedelta(days=29)
            trend_start = max(earliest.date(), floor)
        else:
            trend_start = today - timedelta(days=6)

    count_by_day = {
        row["day"]: row["count"]
        for row in scoped.order_by()
        .annotate(day=TruncDate("created_at"))
        .values("day")
        .annotate(count=Count("id"))
    }
    spent_by_day = {
        row["day"]: row["spent"]
        for row in revenue.order_by()
        .annotate(day=TruncDate("created_at"))
        .values("day")
        .annotate(spent=Sum("total_cents"))
    }
    trend = []
    for day in _days_between(trend_start, trend_end):
        trend.append(
            {
                "date": day.strftime("%Y-%m-%d"),
                "orderCount": count_by_day.get(day, 0) or 0,
                "spentCents": spent_by_day.get(day, 0) or 0,
            }
        )

    return ok(
        stats={
            "range": _range_dict(trend_start, trend_end),
            "all": is_all,
            "orderCount": scoped.count(),
            "completedCount": done_count,
            "cancelledCount": scoped.filter(status=Order.STATUS_CANCELLED).count(),
            "spentCents": spent_cents,
            "avgOrderCents": round(spent_cents / done_count) if done_count else 0,
            "orderTrend": trend,
        }
    )
