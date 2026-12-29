"""配送 AI：路网 A* 路径规划、ETA 预测、多单合并（顺路单）、超时预警与改派建议。

对外接口：
- GET  /fanlaile/api/orders/<id>/map          订单配送地图数据（商家/顾客/骑手位置、轨迹、路网折线、ETA）
- GET  /fanlaile/api/rider/route              骑手合并配送路线规划（取餐→送达顺序、折线、每单 ETA）
- GET  /fanlaile/api/admin/delivery/advice    管理员派单建议（含顺路合并、骑手路线、超时预警、运力与改派建议）
- GET  /fanlaile/api/admin/orders/alerts      超时预警订单列表
- GET  /fanlaile/api/admin/delivery/evaluation 预测误差评估（历史回放 + 在线记录）
- POST /fanlaile/api/admin/orders/<id>/reassign 改派骑手
"""
from datetime import datetime, timedelta
from math import ceil

from django.db import transaction
from django.db.models import Count

from .ai_routing import (
    DEFAULT_RIDER_TO_SHOP,
    HANDOFF_MIN,
    PICKUP_SERVICE_MIN,
    active_rider_orders,
    eta_text,
    evaluation_report,
    finalize_prediction,
    fresh_rider_position,
    get_eta_model,
    order_eta_info,
    order_map_payload,
    plan_rider_route,
    record_prediction,
    route_between,
    travel_minutes,
    valid_coord,
)
from .auth import ApiError, api, body, need_str, ok, to_int
from .models import Order, OrderEvent, Restaurant, Rider, RiderLocation, User
from .pricing import distance_km, is_peak_time

DEFAULT_PREP_MINUTES = 15
ACTIVE_STATUSES = (
    Order.STATUS_PAID,
    Order.STATUS_ACCEPTED,
    Order.STATUS_PREPARING,
    Order.STATUS_READY,
    Order.STATUS_DELIVERING,
)


# ---------------------------------------------------------------- 商家备餐时长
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


def _shop_pt(shop):
    if valid_coord(shop.lat, shop.lng):
        return (shop.lat, shop.lng)
    return None


def estimate_eta(shop, distance=None, now=None, ready_done=False, dest=None):
    """试算 / 通用 ETA（保留旧调用兼容；有坐标时走本地路网 A*，结合校准模型）。"""
    current = now or datetime.now()
    model = get_eta_model(current)
    shop_pt = _shop_pt(shop)
    dest_pt = dest if (dest and valid_coord(dest[0], dest[1])) else None
    breakdown = []
    if ready_done:
        prep, samples = 0, 0
        prep_label = "商家已备餐完成"
    else:
        prep, samples = estimate_prepare_minutes(shop, current)
        prep_label = f"商家备餐（近 7 天平均{'' if samples else '，暂无数据按默认 ' + str(prep) + ' 分钟'}）"
        breakdown.append({"label": prep_label, "minutes": prep})

    route = None
    travel = 0
    if shop_pt and dest_pt:
        travel, route = travel_minutes(shop_pt, dest_pt, now=current, model=model)
        dist_value = route["distanceKm"] if route else (distance or 0)
        route_label = "路网骑行（A* 路径规划）"
    elif distance is not None:
        dist_value = distance
        travel = max(2, int(round(model["minutesPerKm"] * distance * (model["peakFactor"] if is_peak_time(current) else 1.0))))
        route_label = "骑行配送（直线距离估算）"
    else:
        dist_value = distance
        travel = 0
        route_label = "骑行配送"

    if ready_done:
        pickup = PICKUP_SERVICE_MIN
        total = pickup + travel + HANDOFF_MIN
        breakdown.append({"label": "取餐交接", "minutes": pickup})
    else:
        pickup = DEFAULT_RIDER_TO_SHOP + PICKUP_SERVICE_MIN
        total = prep + pickup + travel
        breakdown.append({"label": "骑手到店取餐", "minutes": pickup})
    breakdown.append({"label": route_label, "minutes": travel})
    if is_peak_time(current):
        breakdown.append({"label": "高峰已计入速度模型", "minutes": 0, "note": f"高峰系数 ×{model['peakFactor']}"})
    total = max(5, int(total))
    eta_at = current + timedelta(minutes=total)
    return {
        "etaMinutes": total,
        "etaAt": eta_at.strftime("%H:%M"),
        "etaText": f"预计 {total} 分钟送达（约 {eta_at.strftime('%H:%M')}）",
        "distanceKm": round(dist_value, 2) if dist_value is not None else None,
        "routeDistanceKm": route["distanceKm"] if route else None,
        "breakdown": breakdown,
        "estimated": samples == 0 and not ready_done,
        "model": model,
    }


def quote_eta(shop, dest=None, distance=None, now=None):
    """下单试算 ETA：备餐 + 路网骑行 + 高峰修正；返回含配送费无关的 ETA 结构。"""
    return estimate_eta(shop, distance=distance, now=now, ready_done=False, dest=dest)


# ---------------------------------------------------------------- 骑手订单与路线
def enrich_rider_orders(rider, orders, now=None):
    """为骑手订单附加 ETA；进行中订单使用多单合并路线规划结果。"""
    current = now or datetime.now()
    active = [o for o in orders if o.status in (Order.STATUS_READY, Order.STATUS_DELIVERING)]
    route_map = {}
    if active:
        plan = plan_rider_route(rider, active, current)
        route_map = plan["orderEtas"]
    ready_list, delivering_list, other_list = [], [], []
    for order in orders:
        data = order.to_dict()
        info = route_map.get(order.id)
        if info and order.status == Order.STATUS_DELIVERING:
            risk = info.get("risk", "normal")
            risk_label = {"normal": "准时", "warning": "超时预警", "overdue": "已超时"}.get(risk, "")
            data.update(
                {
                    "routeIndex": info.get("routeIndex", 1),
                    "routeTotal": info.get("routeTotal", 1),
                    "etaMinutes": info.get("etaMinutes", 0),
                    "etaAt": info.get("etaAt", ""),
                    "promisedAt": info.get("promisedAt", ""),
                    "risk": risk,
                    "riskText": risk_label,
                    "lateMinutes": info.get("lateMinutes", 0),
                    "multiOrder": (info.get("routeTotal", 1) or 1) > 1,
                    "etaText": f"路线第 {info.get('routeIndex', 1)}/{info.get('routeTotal', 1)} 站 · 预计 {info.get('etaAt', '--:--')} 送达（约 {info.get('etaMinutes', 0)} 分钟）"
                    + (f" · {risk_label}" if risk != "normal" else ""),
                }
            )
            delivering_list.append(data)
        elif info and order.status == Order.STATUS_READY:
            risk = info.get("risk", "normal")
            risk_label = {"normal": "准时", "warning": "超时预警", "overdue": "已超时"}.get(risk, "")
            data.update(
                {
                    "routeIndex": info.get("routeIndex", 1),
                    "routeTotal": info.get("routeTotal", 1),
                    "etaMinutes": info.get("etaMinutes", 0),
                    "etaAt": info.get("etaAt", ""),
                    "promisedAt": info.get("promisedAt", ""),
                    "risk": risk,
                    "riskText": risk_label,
                    "lateMinutes": info.get("lateMinutes", 0),
                    "multiOrder": (info.get("routeTotal", 1) or 1) > 1,
                    "etaText": f"预计 {info.get('etaAt', '--:--')} 送达（约 {info.get('etaMinutes', 0)} 分钟）"
                    + (f" · {risk_label}" if risk != "normal" else ""),
                }
            )
            ready_list.append(data)
        else:
            if order.status == Order.STATUS_READY:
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


# ---------------------------------------------------------------- 派单 / 顺路合并 / 改派决策
def _rider_eval_for_order(order, rider, now, model, riders_active_orders):
    """评估某骑手接这单的预计送达时间（含顺路合并）。返回候选字典。"""
    shop_pt = _shop_pt(order.restaurant)
    dest_pt = (order.lat, order.lng) if valid_coord(order.lat, order.lng) else None
    rider_pos = fresh_rider_position(rider, now)
    known = rider_pos is not None and shop_pt is not None
    dist = round(distance_km(rider_pos[0], rider_pos[1], shop_pt[0], shop_pt[1]), 2) if known else 2.0

    buffer = max(2, int(round(model["intercept"] - (DEFAULT_RIDER_TO_SHOP + PICKUP_SERVICE_MIN + HANDOFF_MIN))))
    to_shop = DEFAULT_RIDER_TO_SHOP
    if known:
        to_shop, _r = travel_minutes(rider_pos, shop_pt, now=now, model=model)
    to_dest = 0
    if shop_pt and dest_pt:
        to_dest, _r2 = travel_minutes(shop_pt, dest_pt, now=now, model=model)
    elif _order_distance(order):
        to_dest = max(2, int(round(model["minutesPerKm"] * _order_distance(order))))
    direct_eta = prep_wait = 0
    if order.status not in (Order.STATUS_READY, Order.STATUS_DELIVERING):
        prep_wait = max(0, int(round(model["intercept"])))
    direct_eta = max(3, to_shop + PICKUP_SERVICE_MIN + to_dest + HANDOFF_MIN + buffer + prep_wait)

    active = riders_active_orders.get(rider.id, [])
    combine = False
    merged_eta = direct_eta
    merged_extra = 0
    merged_order_count = len(active) + 1
    route_index = 1
    route_total = 1
    if active:
        # 模拟把新单加入该骑手现有在手订单后的合并路线
        plan = plan_rider_route(rider, active + [order], now)
        info = plan["orderEtas"].get(order.id)
        if info:
            merged_eta = max(3, info["etaMinutes"])
            merged_extra = max(0, merged_eta - direct_eta)
            route_index = info.get("routeIndex", 1)
            route_total = info.get("routeTotal", len(active) + 1)
            combine = route_total > 1 and merged_extra <= 12
    eta_min = merged_eta if combine else direct_eta
    eta_at = now + timedelta(minutes=eta_min)
    rating = rider.rating_avg or 0
    active_count = len(active)
    score = eta_min + active_count * 1.2 - rating * 0.4 + (0 if rider.online else 6.0)
    reason_parts = []
    if known:
        reason_parts.append(f"距店约 {dist:g} 公里")
    else:
        reason_parts.append("位置未上报，按 2 公里估算")
    if active_count:
        if combine:
            reason_parts.append(
                f"顺路可合并当前 {active_count} 单，合并后第 {route_index}/{route_total} 站、约 {eta_min} 分钟送达（较单独送多 {merged_extra} 分钟）"
            )
        else:
            reason_parts.append(f"在途 {active_count} 单，单独送约 {eta_min} 分钟")
    else:
        reason_parts.append("当前空闲")
        reason_parts[-1] += f"，预计 {eta_min} 分钟送达"
    if rider.rating_count:
        reason_parts.append(f"评分 {rating:g}")
    return {
        "riderId": rider.id,
        "name": rider.real_name,
        "phone": rider.user.phone if rider.user_id else "",
        "online": rider.online,
        "distanceKm": dist,
        "distanceKnown": known,
        "activeCount": active_count,
        "ratingAvg": round(rating, 2),
        "ratingCount": rider.rating_count,
        "etaMinutes": eta_min,
        "etaAt": eta_at.strftime("%H:%M"),
        "directEtaMinutes": direct_eta,
        "combine": combine,
        "combinedOrderCount": merged_order_count if combine else 0,
        "mergedExtraMinutes": merged_extra if combine else 0,
        "routeIndex": route_index,
        "routeTotal": route_total,
        "score": round(score, 2),
        "reason": "，".join(reason_parts),
    }


def _active_map(now):
    """各骑手在手订单（待取餐已指派 + 配送中）。"""
    rows = list(
        Order.objects.select_related("restaurant")
        .filter(
            rider__isnull=False,
            status__in=[Order.STATUS_READY, Order.STATUS_DELIVERING],
        )
        .order_by("id")
    )
    grouped = {}
    for order in rows:
        grouped.setdefault(order.rider_id, []).append(order)
    return grouped


def _alerts(now, orders=None):
    if orders is None:
        orders = list(
            Order.objects.select_related("restaurant", "rider", "rider__user")
            .filter(status__in=ACTIVE_STATUSES)
            .order_by("created_at")
        )
    alerts = []
    for order in orders:
        info = order_eta_info(order, now)
        if info.get("risk") in ("warning", "overdue"):
            alerts.append(
                {
                    "orderId": order.id,
                    "orderNo": order.order_no,
                    "status": order.status,
                    "statusText": Order.STATUS_TEXT.get(order.status, order.status),
                    "restaurantName": order.restaurant.name,
                    "addressText": order.address_text,
                    "contactName": order.contact_name,
                    "contactPhone": order.contact_phone,
                    "riderId": order.rider_id,
                    "riderName": order.rider.real_name if order.rider_id else "",
                    "risk": info.get("risk"),
                    "riskText": info.get("riskText"),
                    "lateMinutes": info.get("lateMinutes", 0),
                    "predictedOverMinutes": info.get("predictedOverMinutes", 0),
                    "etaMinutes": info.get("etaMinutes", 0),
                    "etaAt": info.get("etaAt", ""),
                    "promisedAt": info.get("promisedAt", ""),
                    "etaText": eta_text(info),
                }
            )
    alerts.sort(key=lambda a: (0 if a["risk"] == "overdue" else 1, -a["lateMinutes"], -a["predictedOverMinutes"]))
    return alerts


def _capacity_summary(riders, active_orders, pending_count, alert_list, now):
    online = [r for r in riders if r.online]
    active_count = len(active_orders)
    online_count = len(online)
    ratio = round(active_count / online_count, 2) if online_count else (99 if active_count else 0)
    shortage = pending_count > 0 and (online_count == 0 or ratio >= 3.0 or len([r for r in online if len(active_orders.get(r.id, [])) == 0]) == 0)
    tips = []
    if online_count == 0:
        tips.append("当前没有在线骑手，请打开骑手端上线或联系骑手。")
    if ratio >= 2.5:
        tips.append(f"在线骑手人均在手 {ratio} 单，运力偏紧：优先合并顺路单、减少空驶。")
    if pending_count > 0 and len([r for r in online if len(active_orders.get(r.id, [])) == 0]) == 0:
        tips.append("没有空闲骑手，请优先使用顺路合并派单，或召回离线骑手、适当放宽承诺时间。")
    if alert_list:
        tips.append(f"有 {len(alert_list)} 单存在超时风险，建议在下方按改派建议处理。")
    if not tips:
        tips.append("当前运力充足，按推荐骑手正常派单即可。")
    return {
        "onlineRiderCount": online_count,
        "riderCount": len(riders),
        "activeOrderCount": active_count,
        "pendingOrderCount": pending_count,
        "loadPerOnlineRider": ratio,
        "shortage": shortage,
        "tips": tips,
    }


def _reassign_suggestions(alert_list, riders, active_orders, now, model):
    suggestions = []
    if not alert_list:
        return suggestions
    for alert in alert_list[:6]:
        order = (
            Order.objects.select_related("restaurant", "rider", "rider__user")
            .filter(id=alert["orderId"])
            .first()
        )
        if order is None or not order.rider_id:
            continue
        current_rider = order.rider
        current_info = order_eta_info(order, now, use_multi=False)
        current_eta = current_info.get("etaMinutes", 0)
        best_alt = None
        for rider in riders:
            if rider.id == current_rider.id or rider.status != Rider.STATUS_APPROVED:
                continue
            # 模拟改派：临时把订单骑手替换为新骑手评估
            old_rider = order.rider
            order.rider = rider
            try:
                info = order_eta_info(order, now, use_multi=True)
                eta = info.get("etaMinutes", 0)
            finally:
                order.rider = old_rider
            if best_alt is None or eta < best_alt[1]:
                best_alt = (rider, eta, info)
        if best_alt is None:
            continue
        rider, eta, info = best_alt
        improvement = current_eta - eta
        overloaded = len(active_orders.get(current_rider.id, [])) >= 3
        if improvement >= 2 or (overloaded and improvement >= 0) or alert["risk"] == "overdue":
            if improvement < 0 and alert["risk"] != "overdue" and not overloaded:
                continue
            suggestions.append(
                {
                    "orderId": order.id,
                    "orderNo": order.order_no,
                    "fromRiderId": current_rider.id,
                    "fromRiderName": current_rider.real_name,
                    "toRiderId": rider.id,
                    "toRiderName": rider.real_name,
                    "toRiderOnline": rider.online,
                    "currentEtaMinutes": current_eta,
                    "newEtaMinutes": eta,
                    "newEtaAt": info.get("etaAt", ""),
                    "improvementMinutes": improvement,
                    "reason": (
                        f"{current_rider.real_name} 当前单量/超时风险较高；"
                        f"改派给{rider.real_name}后预计 {info.get('etaAt', '--:--')} 送达"
                        + (
                            f"，可提前约 {improvement} 分钟"
                            if improvement > 0
                            else f"（ETA 变化 {improvement} 分钟，请结合顺路情况判断）"
                        )
                    ),
                }
            )
    suggestions.sort(key=lambda s: -s["improvementMinutes"])
    return suggestions[:5]


@api(methods=("GET",), auth=True, roles=("admin",))
def delivery_advice(request):
    """管理员派单建议：待派单推荐（含顺路合并）、骑手合并路线、超时预警、运力与改派建议。"""
    now = datetime.now()
    model = get_eta_model(now)
    riders = list(
        Rider.objects.filter(status=Rider.STATUS_APPROVED).select_related("user").order_by("id")
    )
    active_orders = _active_map(now)

    pending_orders = list(
        Order.objects.select_related("restaurant", "user")
        .filter(status=Order.STATUS_READY, rider__isnull=True)
        .order_by("ready_at", "created_at")[:20]
    )
    pending = []
    for order in pending_orders:
        eta = estimate_eta(order.restaurant, distance=_order_distance(order), now=now, ready_done=True,
                           dest=(order.lat, order.lng) if valid_coord(order.lat, order.lng) else None)
        candidates = [
            _rider_eval_for_order(order, rider, now, model, active_orders) for rider in riders
        ]
        # 优先展示顺路合并候选（顺路可显著提升效率），其余按综合得分排序
        candidates.sort(
            key=lambda c: (
                0 if c["combine"] else 1,
                c["etaMinutes"] + (c["mergedExtraMinutes"] if c["combine"] else 0),
                c["score"],
                c["riderId"],
            )
        )
        # 去重并保留前 4 名（优先展示顺路合并候选）
        top = candidates[:4]
        for c in top:
            c["recommended"] = True
        pending.append(
            {
                "orderId": order.id,
                "orderNo": order.order_no,
                "restaurantName": order.restaurant.name,
                "restaurantAddress": order.restaurant.address,
                "addressText": order.address_text,
                "contactName": order.contact_name,
                "contactPhone": order.contact_phone,
                "totalCents": order.total_cents,
                "lat": order.lat,
                "lng": order.lng,
                "shopLat": order.restaurant.lat,
                "shopLng": order.restaurant.lng,
                "distanceKm": eta["distanceKm"],
                "etaMinutes": eta["etaMinutes"],
                "etaAt": eta["etaAt"],
                "etaText": eta["etaText"],
                "recommendedRiders": top,
            }
        )

    routes = []
    for rider in riders:
        orders = active_orders.get(rider.id, [])
        if not orders:
            continue
        plan = plan_rider_route(rider, orders, now)
        rider_pos = fresh_rider_position(rider, now, minutes=30)
        routes.append(
            {
                "riderId": rider.id,
                "riderName": rider.real_name,
                "riderPhone": rider.user.phone if rider.user_id else "",
                "online": rider.online,
                "lat": rider_pos[0] if rider_pos else rider.lat,
                "lng": rider_pos[1] if rider_pos else rider.lng,
                "positionFresh": rider_pos is not None,
                "lastLocationAt": rider.last_location_at.strftime("%H:%M:%S") if rider.last_location_at else "",
                "activeCount": len(orders),
                "totalKm": plan["totalKm"],
                "totalMinutes": plan["totalMinutes"],
                "summary": plan["summary"],
                "polyline": plan["polyline"],
                "stops": plan["stops"],
                "orderEtas": [
                    {
                        **plan["orderEtas"].get(o.id, {}),
                        "orderNo": o.order_no,
                        "restaurantName": o.restaurant.name,
                        "addressText": o.address_text,
                        "status": o.status,
                    }
                    for o in orders
                ],
            }
        )
    routes.sort(key=lambda item: (item["totalMinutes"], item["riderId"]))

    all_active = list(
        Order.objects.select_related("restaurant", "rider", "rider__user").filter(status__in=ACTIVE_STATUSES)
    )
    alert_list = _alerts(now, all_active)
    capacity = _capacity_summary(riders, active_orders, len(pending_orders), alert_list, now)
    reassign = _reassign_suggestions(alert_list, riders, active_orders, now, model)

    return ok(
        advice={
            "pendingOrders": pending,
            "routes": routes,
            "onlineRiderCount": capacity["onlineRiderCount"],
            "riderCount": capacity["riderCount"],
            "capacity": capacity,
            "alerts": alert_list,
            "reassignSuggestions": reassign,
            "riders": [
                {
                    "id": r.id,
                    "name": r.real_name,
                    "phone": r.user.phone if r.user_id else "",
                    "online": r.online,
                    "lat": r.lat,
                    "lng": r.lng,
                    "activeCount": len(active_orders.get(r.id, [])),
                    "positionFresh": fresh_rider_position(r, now, minutes=30) is not None,
                    "lastLocationAt": r.last_location_at.strftime("%H:%M:%S") if r.last_location_at else "",
                    "ratingAvg": r.rating_avg,
                }
                for r in riders
            ],
            "generatedAt": now.strftime("%Y-%m-%d %H:%M:%S"),
            "model": model,
        }
    )


@api(methods=("GET",), auth=True, roles=("admin",))
def order_alerts(request):
    """超时预警订单列表。"""
    now = datetime.now()
    alerts = _alerts(now)
    return ok(
        alerts=alerts,
        overdueCount=sum(1 for a in alerts if a["risk"] == "overdue"),
        warningCount=sum(1 for a in alerts if a["risk"] == "warning"),
        generatedAt=now.strftime("%Y-%m-%d %H:%M:%S"),
    )


@api(methods=("POST",), auth=True, roles=("admin",))
def admin_reassign(request, order_id):
    """管理员改派骑手（支持待取餐/配送中/备餐中等进行中订单）。"""
    data = body(request)
    try:
        rider_id = int(data.get("riderId"))
    except (TypeError, ValueError):
        raise ApiError("请选择改派骑手")
    reason = need_str(data, "reason", max_length=200, required=False)
    with transaction.atomic():
        order = (
            Order.objects.select_for_update()
            .select_related("restaurant", "rider", "rider__user")
            .filter(id=order_id)
            .first()
        )
        if order is None:
            raise ApiError("订单不存在", status=404)
        if order.status not in (Order.STATUS_ACCEPTED, Order.STATUS_PREPARING, Order.STATUS_READY, Order.STATUS_DELIVERING):
            raise ApiError("当前订单状态不支持改派骑手")
        rider = Rider.objects.select_related("user").filter(id=rider_id).first()
        if rider is None:
            raise ApiError("骑手不存在", status=404)
        if rider.status != Rider.STATUS_APPROVED:
            raise ApiError("该骑手尚未通过审核，不能改派")
        prev_rider = order.rider
        if prev_rider and prev_rider.id == rider.id:
            raise ApiError("订单已由该骑手配送，无需改派")
        now = datetime.now()
        order.rider = rider
        order.assigned_at = now
        order.save(update_fields=["rider", "assigned_at", "updated_at"])
        note = f"改派骑手：{rider.real_name}（{rider.user.phone}）"
        if prev_rider:
            note += f"，原骑手：{prev_rider.real_name}"
        if reason:
            note += f"，原因：{reason}"
        OrderEvent.objects.create(
            order=order,
            action="改派骑手",
            from_status=order.status,
            to_status=order.status,
            actor_role="admin",
            actor_name=(request.user_obj.real_name or request.user_obj.nickname or "平台管理员"),
            note=note[:255],
        )
        record_prediction(order, now)
    info = order_eta_info(order, datetime.now())
    return ok(order=order.to_dict(), eta={**info, "etaText": eta_text(info)})


# ---------------------------------------------------------------- 订单地图 / 骑手路线 / 误差评估
def _can_view_order(user, order):
    if user.role == User.ROLE_ADMIN:
        return True
    if user.role == User.ROLE_CUSTOMER and order.user_id == user.id:
        return True
    if user.role == User.ROLE_MERCHANT and order.restaurant.owner_id == user.id:
        return True
    if user.role == User.ROLE_RIDER and order.rider_id and order.rider.user_id == user.id:
        return True
    return False


@api(methods=("GET",), auth=True)
def order_map(request, order_id):
    """订单配送地图：商家位置、顾客地址、骑手实时位置、轨迹、路网路线与 ETA。"""
    order = (
        Order.objects.select_related("restaurant", "restaurant__owner", "user", "rider", "rider__user")
        .filter(id=order_id)
        .first()
    )
    if order is None:
        raise ApiError("订单不存在", status=404)
    if not _can_view_order(request.user_obj, order):
        raise ApiError("无权查看该订单", status=403)
    now = datetime.now()
    payload = order_map_payload(order, now)
    return ok(
        orderId=order.id,
        orderNo=order.order_no,
        status=order.status,
        statusText=Order.STATUS_TEXT.get(order.status, order.status),
        map=payload,
        generatedAt=now.strftime("%Y-%m-%d %H:%M:%S"),
    )


@api(methods=("GET",), auth=True, roles=("rider",))
def rider_route(request):
    """骑手合并配送路线：取餐/送达顺序、路网折线、每单 ETA 与预警。"""
    rider = Rider.objects.select_related("user").filter(user=request.user_obj).first()
    if rider is None:
        raise ApiError("尚未提交骑手申请", status=404)
    if rider.status != Rider.STATUS_APPROVED:
        raise ApiError("骑手账号尚未通过审核", status=403)
    now = datetime.now()
    orders = active_rider_orders(rider, now)
    plan = plan_rider_route(rider, orders, now)
    warnings = [
        {
            "orderId": oid,
            "orderNo": info.get("orderNo"),
            "risk": info.get("risk"),
            "riskText": {"normal": "准时", "warning": "超时预警", "overdue": "已超时"}.get(info.get("risk"), "准时"),
            "lateMinutes": info.get("lateMinutes", 0),
            "etaAt": info.get("etaAt", ""),
            "promisedAt": info.get("promisedAt", ""),
            "routeIndex": info.get("routeIndex"),
            "routeTotal": info.get("routeTotal"),
        }
        for oid, info in plan["orderEtas"].items()
        if info.get("risk") in ("warning", "overdue")
    ]
    rider_pos = fresh_rider_position(rider, now, minutes=30)
    return ok(
        route={
            "stops": plan["stops"],
            "polyline": plan["polyline"],
            "orderEtas": {str(k): v for k, v in plan["orderEtas"].items()},
            "totalKm": plan["totalKm"],
            "totalMinutes": plan["totalMinutes"],
            "summary": plan["summary"],
            "startPoint": plan.get("startPoint"),
        },
        orders=enrich_rider_orders(rider, orders, now),
        warnings=warnings,
        rider={
            "id": rider.id,
            "name": rider.real_name,
            "lat": rider_pos[0] if rider_pos else rider.lat,
            "lng": rider_pos[1] if rider_pos else rider.lng,
            "positionFresh": rider_pos is not None,
            "lastLocationAt": rider.last_location_at.strftime("%Y-%m-%d %H:%M:%S") if rider.last_location_at else "",
            "online": rider.online,
        },
        generatedAt=now.strftime("%Y-%m-%d %H:%M:%S"),
    )


@api(methods=("GET",), auth=True, roles=("admin",))
def delivery_evaluation(request):
    """预测误差评估：历史回放（MAE/RMSE/MAPE/命中率）+ 上线后在线预测误差。"""
    try:
        days = int(request.GET.get("days", 30))
    except (TypeError, ValueError):
        days = 30
    days = max(1, min(180, days))
    report = evaluation_report(days=days)
    return ok(evaluation=report)
