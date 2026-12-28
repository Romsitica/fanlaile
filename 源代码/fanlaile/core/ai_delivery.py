"""阶段 8 AI：配送 ETA 估算、推荐骑手与多单配送路径规划。

- ETA = 商家备餐时长（近 7 天真实「接单→备餐完成」均值，无数据按 15 分钟）
  + 骑手到店取餐 5 分钟 + 骑行时间（20km/h，超过 3 公里按 18km/h）+ 高峰缓冲 5 分钟；
- 管理员派单建议：按「在线 + 距店距离 + 当前在途单数 + 评分」综合评分给待取餐订单推荐骑手；
- 配送路径：骑手多单在途时用最近邻贪心规划配送顺序，给出每单预计送达时间。
"""
from datetime import datetime, timedelta
from math import ceil

from django.db.models import Count

from .auth import api, ok
from .models import Order, Rider
from .pricing import distance_km, is_peak_time

AVG_SPEED_KMH = 20.0
FAR_SPEED_KMH = 18.0
FAR_DISTANCE_KM = 3.0
PICKUP_MINUTES = 5
PEAK_BUFFER_MINUTES = 5
DEFAULT_PREP_MINUTES = 15
HANDOFF_MINUTES = 3
LOCATION_FRESH_MINUTES = 30


def _ride_minutes(distance):
    """按距离估算骑行分钟数（至少 3 分钟）。"""
    value = FAR_DISTANCE_KM if distance is None else max(0.0, float(distance))
    speed = AVG_SPEED_KMH if value <= FAR_DISTANCE_KM else FAR_SPEED_KMH
    return max(3, int(ceil(value / speed * 60)))


def estimate_prepare_minutes(shop, now=None):
    """近 7 天该店「商家接单→备餐完成」的平均时长，返回 (分钟, 样本数)。"""
    current = now or datetime.now()
    since = current - timedelta(days=7)
    orders = Order.objects.filter(
        restaurant=shop,
        status__in=[
            Order.STATUS_READY,
            Order.STATUS_DELIVERING,
            Order.STATUS_DELIVERED,
            Order.STATUS_SETTLED,
            Order.STATUS_REVIEWED,
        ],
        accepted_at__isnull=False,
        ready_at__isnull=False,
        accepted_at__gte=since,
    ).order_by("-ready_at")[:30]
    samples = []
    for order in orders:
        if order.ready_at >= order.accepted_at:
            samples.append((order.ready_at - order.accepted_at).total_seconds() / 60.0)
    if not samples:
        return DEFAULT_PREP_MINUTES, 0
    average = sum(samples) / len(samples)
    return max(5, min(45, int(round(average)))), len(samples)


def estimate_eta(shop, distance=None, now=None, ready_done=False):
    """估算送达时长；ready_done=True 表示商家已备餐完成（待取餐/配送阶段）。"""
    current = now or datetime.now()
    if ready_done:
        prep, samples = 0, 0
        prep_label = "商家已备餐完成"
    else:
        prep, samples = estimate_prepare_minutes(shop, current)
        prep_label = f"商家备餐（近 7 天平均{'' if samples else '，暂无数据按默认 ' + str(prep) + ' 分钟'}）"
    ride = _ride_minutes(distance)
    peak = PEAK_BUFFER_MINUTES if is_peak_time(current) else 0
    total = prep + PICKUP_MINUTES + ride + peak
    breakdown = [
        {"label": prep_label, "minutes": prep},
        {"label": "骑手到店取餐", "minutes": PICKUP_MINUTES},
        {"label": "骑行配送", "minutes": ride},
    ]
    if peak:
        breakdown.append({"label": "高峰时段缓冲", "minutes": peak})
    eta_at = current + timedelta(minutes=total)
    return {
        "etaMinutes": total,
        "etaAt": eta_at.strftime("%H:%M"),
        "etaText": f"预计 {total} 分钟送达（约 {eta_at.strftime('%H:%M')}）",
        "distanceKm": round(distance, 2) if distance is not None else None,
        "breakdown": breakdown,
        "estimated": samples == 0 and not ready_done,
    }


def _order_distance(order):
    """订单配送距离：优先取订单快照，其次用店铺与收货坐标计算。"""
    if order.distance_km is not None:
        return order.distance_km
    shop = order.restaurant
    if (
        shop.lat is not None
        and shop.lng is not None
        and order.lat is not None
        and order.lng is not None
    ):
        return round(distance_km(shop.lat, shop.lng, order.lat, order.lng), 2)
    return None


def _rider_position(rider, now):
    """骑手最近位置：仅在 30 分钟内上报过才视为有效。"""
    if (
        rider.lat is not None
        and rider.lng is not None
        and rider.last_location_at is not None
        and (now - rider.last_location_at).total_seconds() <= LOCATION_FRESH_MINUTES * 60
    ):
        return rider.lat, rider.lng
    return None


def _rider_candidates(shop, riders, active_map, now):
    """为店铺订单挑选推荐骑手（综合分越低越优）。"""
    online = [rider for rider in riders if rider.online]
    pool = online or riders
    candidates = []
    for rider in pool:
        position = _rider_position(rider, now)
        if position and shop.lat is not None and shop.lng is not None:
            dist = round(distance_km(position[0], position[1], shop.lat, shop.lng), 2)
            known = True
        else:
            dist = 2.0
            known = False
        active = active_map.get(rider.id, 0)
        rating = rider.rating_avg or 0
        score = dist + active * 2.5 + (5 - rating) * 0.5 - (0.5 if rider.online else 0)
        parts = [f"距店约 {dist:g} 公里" if known else "位置未上报，按 2 公里估算"]
        parts.append(f"在途 {active} 单" if active else "当前空闲")
        if rider.rating_count:
            parts.append(f"评分 {rating:g}")
        candidates.append(
            {
                "riderId": rider.id,
                "name": rider.real_name,
                "phone": rider.user.phone,
                "online": rider.online,
                "distanceKm": dist,
                "distanceKnown": known,
                "activeCount": active,
                "ratingAvg": round(rating, 2),
                "ratingCount": rider.rating_count,
                "score": round(score, 2),
                "reason": "，".join(parts),
            }
        )
    candidates.sort(key=lambda c: (c["score"], c["distanceKm"], c["activeCount"], c["riderId"]))
    return candidates[:3]


def _route_for_rider(rider, orders, now):
    """对骑手配送中的订单做最近邻路径规划，返回按配送顺序排列的站点列表。"""
    stops = []
    for order in orders:
        stops.append(
            {
                "order": order,
                "orderId": order.id,
                "orderNo": order.order_no,
                "restaurantName": order.restaurant.name,
                "addressText": order.address_text,
                "lat": order.lat,
                "lng": order.lng,
                "fallbackKm": _order_distance(order) or FAR_DISTANCE_KM,
            }
        )
    with_coords = [s for s in stops if s["lat"] is not None and s["lng"] is not None]
    without_coords = sorted(
        [s for s in stops if s["lat"] is None or s["lng"] is None],
        key=lambda s: (s["fallbackKm"], s["orderId"]),
    )

    origin = _rider_position(rider, now)
    if origin is None and orders:
        first_shop = orders[0].restaurant
        if first_shop.lat is not None and first_shop.lng is not None:
            origin = (first_shop.lat, first_shop.lng)

    ordered = []
    current = origin
    pool = list(with_coords)
    while pool:
        if current is None:
            nxt = pool.pop(0)
            leg = nxt["fallbackKm"]
        else:
            nxt = min(
                pool,
                key=lambda s: (distance_km(current[0], current[1], s["lat"], s["lng"]), s["orderId"]),
            )
            pool.remove(nxt)
            leg = round(distance_km(current[0], current[1], nxt["lat"], nxt["lng"]), 2)
        ordered.append((nxt, leg))
        current = (nxt["lat"], nxt["lng"])
    for stop in without_coords:
        ordered.append((stop, stop["fallbackKm"]))

    result = []
    cumulative_km = 0.0
    cumulative_min = 0
    for index, (stop, leg) in enumerate(ordered, start=1):
        cumulative_km += leg
        ride = max(3, int(ceil(leg / AVG_SPEED_KMH * 60))) if leg > 0 else 0
        cumulative_min += ride + HANDOFF_MINUTES
        eta_at = now + timedelta(minutes=cumulative_min)
        result.append(
            {
                "routeIndex": index,
                "orderId": stop["orderId"],
                "orderNo": stop["orderNo"],
                "restaurantName": stop["restaurantName"],
                "addressText": stop["addressText"],
                "legKm": round(leg, 2),
                "cumulativeKm": round(cumulative_km, 2),
                "etaMinutes": cumulative_min,
                "etaAt": eta_at.strftime("%H:%M"),
            }
        )
    return result


def enrich_rider_orders(rider, orders, now=None):
    """为骑手订单附加 ETA；配送中订单按最近邻路线排序并标注第几站。"""
    current = now or datetime.now()
    delivering = [order for order in orders if order.status == Order.STATUS_DELIVERING]
    route_map = {}
    if delivering:
        route_map = {
            stop["orderId"]: stop for stop in _route_for_rider(rider, delivering, current)
        }
    ready_list, delivering_list, other_list = [], [], []
    for order in orders:
        data = order.to_dict()
        if order.status == Order.STATUS_DELIVERING and order.id in route_map:
            stop = route_map[order.id]
            data.update(
                {
                    "routeIndex": stop["routeIndex"],
                    "routeTotal": len(route_map),
                    "legKm": stop["legKm"],
                    "cumulativeKm": stop["cumulativeKm"],
                    "etaMinutes": stop["etaMinutes"],
                    "etaAt": stop["etaAt"],
                    "etaText": f"路线第 {stop['routeIndex']}/{len(route_map)} 站 · 预计 {stop['etaAt']} 送达（约 {stop['etaMinutes']} 分钟）",
                }
            )
            delivering_list.append(data)
        elif order.status == Order.STATUS_READY:
            eta = estimate_eta(order.restaurant, distance=_order_distance(order), now=current, ready_done=True)
            data.update(
                {
                    "etaMinutes": eta["etaMinutes"],
                    "etaAt": eta["etaAt"],
                    "etaText": eta["etaText"],
                    "breakdown": eta["breakdown"],
                }
            )
            ready_list.append(data)
        else:
            other_list.append(data)
    delivering_list.sort(key=lambda item: (item.get("routeIndex", 0), item.get("id", 0)))
    ready_list.sort(key=lambda item: (item.get("etaMinutes", 0), item.get("id", 0)))
    return ready_list + delivering_list + other_list


@api(methods=("GET",), auth=True, roles=("admin",))
def delivery_advice(request):
    """管理员派单建议：待指派订单的推荐骑手与 ETA，以及各骑手在途订单的配送顺序。"""
    now = datetime.now()
    riders = list(Rider.objects.filter(status=Rider.STATUS_APPROVED).select_related("user"))
    active_map = {
        row["rider_id"]: row["count"]
        for row in Order.objects.filter(
            status=Order.STATUS_DELIVERING, rider__isnull=False
        )
        .values("rider_id")
        .annotate(count=Count("id"))
    }

    pending_orders = list(
        Order.objects.select_related("restaurant", "user")
        .filter(status=Order.STATUS_READY, rider__isnull=True)
        .order_by("ready_at", "created_at")[:20]
    )
    pending = []
    for order in pending_orders:
        eta = estimate_eta(
            order.restaurant, distance=_order_distance(order), now=now, ready_done=True
        )
        pending.append(
            {
                "orderId": order.id,
                "orderNo": order.order_no,
                "restaurantName": order.restaurant.name,
                "addressText": order.address_text,
                "contactName": order.contact_name,
                "contactPhone": order.contact_phone,
                "totalCents": order.total_cents,
                "distanceKm": eta["distanceKm"],
                "etaMinutes": eta["etaMinutes"],
                "etaAt": eta["etaAt"],
                "etaText": eta["etaText"],
                "recommendedRiders": _rider_candidates(order.restaurant, riders, active_map, now),
            }
        )

    delivering = list(
        Order.objects.select_related("restaurant", "rider", "rider__user")
        .filter(status=Order.STATUS_DELIVERING, rider__isnull=False)
        .order_by("assigned_at", "id")
    )
    grouped = {}
    for order in delivering:
        grouped.setdefault(order.rider_id, {"rider": order.rider, "orders": []})["orders"].append(order)
    routes = []
    for group in grouped.values():
        rider = group["rider"]
        stops = _route_for_rider(rider, group["orders"], now)
        routes.append(
            {
                "riderId": rider.id,
                "riderName": rider.real_name,
                "riderPhone": rider.user.phone,
                "online": rider.online,
                "totalKm": stops[-1]["cumulativeKm"] if stops else 0,
                "totalMinutes": stops[-1]["etaMinutes"] if stops else 0,
                "stops": stops,
            }
        )
    routes.sort(key=lambda item: (item["totalMinutes"], item["riderId"]))
    return ok(
        advice={
            "pendingOrders": pending,
            "routes": routes,
            "onlineRiderCount": sum(1 for rider in riders if rider.online),
            "riderCount": len(riders),
        }
    )
