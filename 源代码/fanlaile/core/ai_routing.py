"""配送路网 A* 路径规划、ETA 预测、多单合并（顺路单）、误差评估与超时/改派决策。

依赖：
- 本地网格路网：将经纬度投影为公里平面，路口间距约 420m，主干道（每 4 条路）更快、
  支路略慢，并叠加坐标哈希生成的确定性拥堵系数；A*（曼哈顿启发）求最短路网折线。
- 历史速度校准：取近 45 天已送达订单（ready_at → delivered_at）按里程做线性回归，
  得到基础耗时（取餐/交接/找址）与每公里耗时，高峰时段叠加高峰系数。
- 多单合并规划：对骑手在途订单做「取餐→送达」时间窗路径优化（小规模精确枚举，
  大规模贪心+插入），目标 = 迟到惩罚 + 总完成时间 + 里程；给出每单 ETA 与路线折线。
- 超时预警：按「承诺送达时间」对比预计送达时间划分 normal/warning/overdue。
- 误差评估：对历史完成订单做模型回放（MAE/RMSE/MAPE/±5 分钟命中率），并对
  上线后记录的 DeliveryPrediction 计算在线误差。
"""
import hashlib
import heapq
import math
from datetime import datetime, timedelta
from functools import lru_cache
from itertools import permutations

from .pricing import distance_km, is_peak_time

# ---------------------------------------------------------------- 常量
KM_PER_LAT = 110.574
KM_PER_LNG_EQ = 111.320
BLOCK_KM = 0.42          # 路网网格间距（公里）
ROAD_DETOUR = 1.12       # 回归里程 ≈ 直线里程 × 绕行系数
PICKUP_SERVICE_MIN = 2   # 到店取餐交接耗时
HANDOFF_MIN = 2          # 交付给顾客耗时
DEFAULT_RIDER_TO_SHOP = 4
SLA_BUFFER_MIN = 8       # 承诺送达在 ETA 基础上预留缓冲
MAX_MULTI_ORDERS = 4     # 多单合并参与精确规划的上限（超过走贪心）
PEAK_HOURS = ((11, 30, 13, 30), (17, 30, 19, 30))

_MODEL_CACHE = {"at": None, "value": None}
_MODEL_TTL_SECONDS = 120


# ---------------------------------------------------------------- 路网 A*
def _ref_lng_scale(lat_deg):
    return KM_PER_LNG_EQ * math.cos(math.radians(lat_deg))


def _xy(lat, lng, ref_lat):
    return lng * _ref_lng_scale(ref_lat), lat * KM_PER_LAT


def _latlng(x, y, ref_lat):
    return y / KM_PER_LAT, x / _ref_lng_scale(ref_lat)


def _edge_factor(ax, ay, bx, by):
    """路段通行系数（越大越快）：主干道 1.12 / 支路 0.92，叠加坐标哈希拥堵 0.90~1.06。"""
    main = (ax == bx and ax % 4 == 0) or (ay == by and ay % 4 == 0)
    base = 1.12 if main else 0.92
    key = "%d,%d,%d,%d" % (min(ax, bx), min(ay, by), max(ax, bx), max(ay, by))
    digest = hashlib.md5(key.encode("utf-8")).digest()
    congestion = 0.90 + (digest[0] / 255.0) * 0.16
    return base * congestion


def _simplify(points):
    """仅保留折线的端点与转向点，减小前端绘制压力。"""
    if len(points) <= 2:
        return points
    out = [points[0]]
    for i in range(1, len(points) - 1):
        p0, p1, p2 = points[i - 1], points[i], points[i + 1]
        d1 = (round(p1[0] - p0[0], 7), round(p1[1] - p0[1], 7))
        d2 = (round(p2[0] - p1[0], 7), round(p2[1] - p1[1], 7))
        cross = d1[0] * d2[1] - d1[1] * d2[0]
        if abs(cross) > 1e-12:
            out.append(p1)
    out.append(points[-1])
    return out


@lru_cache(maxsize=512)
def _grid_route(a_lat, a_lng, b_lat, b_lng):
    """A* 路网寻路（输入保留 4 位小数）。返回 (折线 tuple, 距离 km, 有效里程 km)。"""
    ref_lat = (a_lat + b_lat) / 2.0
    x1, y1 = _xy(a_lat, a_lng, ref_lat)
    x2, y2 = _xy(b_lat, b_lng, ref_lat)
    straight = distance_km(a_lat, a_lng, b_lat, b_lng)
    if straight < 0.18:
        return ((a_lat, a_lng), (b_lat, b_lng)), round(straight, 3), round(straight * 1.12, 3)
    # 跨城/异常远距离地址不做网格 A*（网格规模会爆炸），直接用直线折线与绕行系数估算
    if straight > 25:
        return ((a_lat, a_lng), (b_lat, b_lng)), round(straight, 3), round(straight * ROAD_DETOUR, 3)

    sx, sy = round(x1 / BLOCK_KM), round(y1 / BLOCK_KM)
    ex, ey = round(x2 / BLOCK_KM), round(y2 / BLOCK_KM)
    start_xy = (sx * BLOCK_KM, sy * BLOCK_KM)
    end_xy = (ex * BLOCK_KM, ey * BLOCK_KM)
    access1 = math.hypot(x1 - start_xy[0], y1 - start_xy[1])
    access2 = math.hypot(x2 - end_xy[0], y2 - end_xy[1])

    if (sx, sy) == (ex, ey):
        pts = _simplify([(a_lat, a_lng), _latlng(end_xy[0], end_xy[1], ref_lat), (b_lat, b_lng)])
        return tuple((round(p[0], 6), round(p[1], 6)) for p in pts), round(access1 + access2, 3), round((access1 + access2) * 1.12, 3)

    min_x, max_x = min(sx, ex) - 6, max(sx, ex) + 6
    min_y, max_y = min(sy, ey) - 6, max(sy, ey) + 6
    max_factor = 1.20  # 保证启发函数可采纳

    def heuristic(x, y):
        return (abs(x - ex) + abs(y - ey)) * BLOCK_KM / max_factor

    frontier = [(heuristic(sx, sy), 0.0, sx, sy)]
    came = {(sx, sy): None}
    cost_map = {(sx, sy): 0.0}
    goal = (ex, ey)
    while frontier:
        _prio, cost, cx, cy = heapq.heappop(frontier)
        if (cx, cy) == goal:
            break
        if cost > cost_map.get((cx, cy), 1e18) + 1e-9:
            continue
        for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
            if not (min_x <= nx <= max_x and min_y <= ny <= max_y):
                continue
            factor = _edge_factor(cx, cy, nx, ny)
            step = BLOCK_KM / factor
            new_cost = cost + step
            key = (nx, ny)
            if new_cost < cost_map.get(key, 1e18) - 1e-9:
                cost_map[key] = new_cost
                came[key] = (cx, cy)
                heapq.heappush(frontier, (new_cost + heuristic(nx, ny), new_cost, nx, ny))

    if goal not in came:
        # 极端情况退化为直线
        return ((a_lat, a_lng), (b_lat, b_lng)), round(straight, 3), round(straight * 1.12, 3)

    nodes = []
    cur = goal
    while cur is not None:
        nodes.append(cur)
        cur = came.get(cur)
    nodes.reverse()

    pts = [(a_lat, a_lng)]
    for gx, gy in nodes:
        pts.append(_latlng(gx * BLOCK_KM, gy * BLOCK_KM, ref_lat))
    pts.append((b_lat, b_lng))
    pts = _simplify(pts)
    grid_dist = (len(nodes) - 1) * BLOCK_KM
    dist_total = access1 + grid_dist + access2
    effective = access1 + (cost_map[goal]) + access2
    return tuple((round(p[0], 6), round(p[1], 6)) for p in pts), round(dist_total, 3), round(effective, 3)


def valid_coord(lat, lng):
    return lat is not None and lng is not None and -90 <= float(lat) <= 90 and -180 <= float(lng) <= 180


def route_between(a, b):
    """a/b 为 (lat,lng) 或 None。返回路网路线 dict。"""
    if not a or not b or not valid_coord(a[0], a[1]) or not valid_coord(b[0], b[1]):
        return None
    key_a = (round(float(a[0]), 4), round(float(a[1]), 4))
    key_b = (round(float(b[0]), 4), round(float(b[1]), 4))
    pts, dist, eff = _grid_route(key_a[0], key_a[1], key_b[0], key_b[1])
    return {
        "polyline": [[p[0], p[1]] for p in pts],
        "distanceKm": round(dist, 2),
        "effectiveKm": round(eff, 2),
    }


# ---------------------------------------------------------------- ETA 模型（历史速度校准）
def _haversine(a, b):
    if not a or not b:
        return None
    return distance_km(a[0], a[1], b[0], b[1])


def get_eta_model(now=None, force=False):
    """近 45 天历史配送数据回归：actual = intercept + slope × 里程；高峰附加系数。"""
    current = now or datetime.now()
    cached = _MODEL_CACHE.get("value")
    cached_at = _MODEL_CACHE.get("at")
    if (
        not force
        and cached is not None
        and cached_at is not None
        and (current - cached_at).total_seconds() < _MODEL_TTL_SECONDS
    ):
        return cached

    from .models import Order  # 延迟导入避免循环依赖

    since = current - timedelta(days=45)
    rows = (
        Order.objects.filter(
            status__in=[Order.STATUS_DELIVERED, Order.STATUS_SETTLED, Order.STATUS_REVIEWED],
            ready_at__isnull=False,
            delivered_at__isnull=False,
            ready_at__gte=since,
        )
        .values_list("ready_at", "delivered_at", "distance_km", "restaurant__lat", "restaurant__lng", "lat", "lng")
    )
    xs, ys, peak_ys, off_ys = [], [], [], []
    for ready_at, delivered_at, dist_snap, s_lat, s_lng, d_lat, d_lng in rows:
        actual = (delivered_at - ready_at).total_seconds() / 60.0
        if actual < 1 or actual > 150:
            continue
        km = dist_snap
        if not km:
            km = _haversine((s_lat, s_lng), (d_lat, d_lng))
        if not km or km <= 0.05:
            continue
        xs.append(km * ROAD_DETOUR)
        ys.append(actual)
        rate = actual / max(0.3, km)
        if is_peak_time(ready_at):
            peak_ys.append(rate)
        else:
            off_ys.append(rate)

    calibrated = len(xs) >= 5
    if calibrated:
        n = len(xs)
        mean_x = sum(xs) / n
        mean_y = sum(ys) / n
        var_x = sum((x - mean_x) ** 2 for x in xs) / n
        cov = sum((x - mean_x) * (y - mean_y) for x, y in zip(xs, ys)) / n
        slope = cov / var_x if var_x > 1e-9 else 0.0
        slope = max(1.2, min(6.0, slope))
        intercept = mean_y - slope * mean_x
        intercept = max(2.0, min(18.0, intercept))
    else:
        slope, intercept = 2.4, 5.0

    peak_factor = 1.12
    if len(peak_ys) >= 3 and len(off_ys) >= 3:
        avg_peak = sum(peak_ys) / len(peak_ys)
        avg_off = sum(off_ys) / len(off_ys)
        if avg_off > 0:
            peak_factor = max(1.0, min(1.3, avg_peak / avg_off))

    model = {
        "intercept": round(intercept, 2),
        "minutesPerKm": round(slope, 2),
        "peakFactor": round(peak_factor, 2),
        "samples": len(xs),
        "calibrated": calibrated,
        "avgSpeedKmh": round(60.0 / slope, 1),
        "peakSamples": len(peak_ys),
        "offPeakSamples": len(off_ys),
    }
    _MODEL_CACHE["at"] = current
    _MODEL_CACHE["value"] = model
    return model


def travel_minutes(a, b, now=None, model=None, use_route=True):
    """路网骑行分钟（使用校准模型，高峰叠加系数）；返回 (minutes, route dict)。"""
    current = now or datetime.now()
    model = model or get_eta_model(current)
    if not a or not b:
        return 0, None
    route = route_between(a, b) if use_route else None
    km = route["distanceKm"] if route else distance_km(a[0], a[1], b[0], b[1])
    minutes = model["minutesPerKm"] * km * model["peakFactor"] if is_peak_time(current) else model["minutesPerKm"] * km
    return max(2, int(round(minutes))), route


def prep_remaining_minutes(order, now, model=None):
    """订单出餐剩余等待时间（商家备餐）：已就绪为 0，否则按近 7 天平均备餐时长估算。"""
    from .ai_delivery import estimate_prepare_minutes
    from .models import Order

    if order.status in (
        Order.STATUS_READY,
        Order.STATUS_DELIVERING,
        Order.STATUS_DELIVERED,
        Order.STATUS_SETTLED,
        Order.STATUS_REVIEWED,
    ):
        return 0
    prep_avg, _samples = estimate_prepare_minutes(order.restaurant, now)
    base = order.accepted_at or order.paid_at or order.created_at or now
    ready_est = base + timedelta(minutes=prep_avg)
    return max(0, int(math.ceil((ready_est - now).total_seconds() / 60.0)))


def _coords_of(order):
    shop = order.restaurant
    shop_pt = (shop.lat, shop.lng) if valid_coord(shop.lat, shop.lng) else None
    dest_pt = (order.lat, order.lng) if valid_coord(order.lat, order.lng) else None
    return shop_pt, dest_pt


def _order_distance(order):
    if order.distance_km is not None:
        return float(order.distance_km)
    shop_pt, dest_pt = _coords_of(order)
    if shop_pt and dest_pt:
        return distance_km(shop_pt[0], shop_pt[1], dest_pt[0], dest_pt[1])
    return None


def fresh_rider_position(rider, now=None, minutes=10):
    current = now or datetime.now()
    if (
        rider is not None
        and valid_coord(rider.lat, rider.lng)
        and rider.last_location_at is not None
        and (current - rider.last_location_at).total_seconds() <= minutes * 60
    ):
        return (rider.lat, rider.lng)
    return None


def active_rider_orders(rider, now=None, exclude_order_id=None):
    """骑手当前在手订单（待取餐/配送中），用于多单合并规划。"""
    from .models import Order

    if rider is None:
        return []
    qs = (
        Order.objects.select_related("restaurant")
        .filter(rider=rider, status__in=[Order.STATUS_READY, Order.STATUS_DELIVERING])
        .order_by("id")
    )
    rows = list(qs)
    if exclude_order_id:
        rows = [o for o in rows if o.id != exclude_order_id]
    return rows


def _promised_at(order, now, model, shop_pt, dest_pt):
    """承诺送达时间：以商家备餐完成为基准（就绪时间/预计就绪时间）+ 校准 ETA + 缓冲。"""
    from .models import Order

    base = order.ready_at
    if base is None:
        if order.status in (Order.STATUS_ACCEPTED, Order.STATUS_PREPARING):
            from .ai_delivery import estimate_prepare_minutes

            prep_avg, _ = estimate_prepare_minutes(order.restaurant, now)
            base_start = order.accepted_at or order.paid_at or order.created_at or now
            base = base_start + timedelta(minutes=prep_avg)
        elif order.status in (Order.STATUS_READY, Order.STATUS_DELIVERING):
            base = order.ready_at or now
        else:
            base = now
    travel = 0
    if shop_pt and dest_pt:
        travel, _route = travel_minutes(shop_pt, dest_pt, now=now, model=model)
    elif _order_distance(order):
        travel = max(2, int(round(model["minutesPerKm"] * _order_distance(order))))
    total = int(round(model["intercept"] + travel + SLA_BUFFER_MIN + PICKUP_SERVICE_MIN))
    return base + timedelta(minutes=max(20, total))


def _risk_of(now, predicted_dt, promised_dt, delivered_at=None):
    if delivered_at is not None:
        late = int(round((delivered_at - promised_dt).total_seconds() / 60.0))
        return ("overdue" if late > 0 else "normal"), max(0, late)
    late = int(round((now - promised_dt).total_seconds() / 60.0))
    if late > 0 or predicted_dt > promised_dt:
        return "overdue", max(0, late)
    if predicted_dt > promised_dt - timedelta(minutes=5) or now > promised_dt - timedelta(minutes=10):
        return "warning", 0
    return "normal", 0


def order_eta_info(order, now=None, use_multi=True):
    """订单配送 ETA、承诺时间与超时风险。优先使用骑手多单合并路线结果。"""
    from .models import Order

    current = now or datetime.now()
    model = get_eta_model(current)
    shop_pt, dest_pt = _coords_of(order)
    base_info = {
        "etaMinutes": 0,
        "etaAt": "",
        "etaDateTime": None,
        "promisedAt": "",
        "promisedDateTime": None,
        "risk": "normal",
        "riskText": "准时",
        "lateMinutes": 0,
        "predictedOverMinutes": 0,
        "distanceKm": _order_distance(order),
        "breakdown": [],
        "model": model,
    }
    promised = _promised_at(order, current, model, shop_pt, dest_pt)

    # 已完成 / 已取消：给出最终准时情况
    if order.status in (Order.STATUS_DELIVERED, Order.STATUS_SETTLED, Order.STATUS_REVIEWED, Order.STATUS_CANCELLED):
        delivered = order.delivered_at or order.settled_at or current
        risk, late = _risk_of(current, delivered, promised, delivered_at=delivered)
        eta_min = int(round((delivered - (order.ready_at or order.created_at or delivered)).total_seconds() / 60.0))
        base_info.update(
            {
                "etaMinutes": max(0, eta_min),
                "etaAt": delivered.strftime("%H:%M"),
                "etaDateTime": delivered,
                "promisedAt": promised.strftime("%H:%M"),
                "promisedDateTime": promised,
                "risk": risk,
                "riskText": "已超时" if risk == "overdue" else "准时",
                "lateMinutes": late,
                "deliveredAt": delivered.strftime("%Y-%m-%d %H:%M:%S"),
            }
        )
        return base_info

    # 骑手多单合并：优先取合并路线中的预计送达
    rider = order.rider
    multi_summary = None
    if use_multi and rider is not None:
        active = active_rider_orders(rider, current)
        if len(active) > 1 and any(o.id == order.id for o in active):
            plan = plan_rider_route(rider, active, current)
            multi_summary = plan["orderEtas"].get(order.id)

    if multi_summary:
        eta_min = multi_summary["etaMinutes"]
        eta_dt = current + timedelta(minutes=eta_min)
        risk, late = _risk_of(current, eta_dt, promised)
        over = max(0, int(round((eta_dt - promised).total_seconds() / 60.0)))
        base_info.update(
            {
                "etaMinutes": eta_min,
                "etaAt": eta_dt.strftime("%H:%M"),
                "etaDateTime": eta_dt,
                "promisedAt": promised.strftime("%H:%M"),
                "promisedDateTime": promised,
                "risk": risk,
                "riskText": {"normal": "准时", "warning": "超时预警", "overdue": "已超时"}[risk],
                "lateMinutes": late,
                "predictedOverMinutes": over,
                "breakdown": multi_summary.get("breakdown", []),
                "multiOrder": True,
                "routeIndex": multi_summary.get("routeIndex"),
                "routeTotal": multi_summary.get("routeTotal"),
            }
        )
        return base_info

    # 单车计算
    prep_remaining = prep_remaining_minutes(order, current, model)
    buffer = max(2, int(round(model["intercept"] - (DEFAULT_RIDER_TO_SHOP + PICKUP_SERVICE_MIN + HANDOFF_MIN))))
    breakdown = []
    if prep_remaining:
        breakdown.append({"label": "商家出餐等待", "minutes": prep_remaining})

    if order.status == Order.STATUS_DELIVERING:
        rider_pos = fresh_rider_position(rider, current)
        start_pt = rider_pos or shop_pt
        to_dest = 0
        if start_pt and dest_pt:
            to_dest, _route = travel_minutes(start_pt, dest_pt, now=current, model=model)
        elif _order_distance(order):
            to_dest = max(2, int(round(model["minutesPerKm"] * _order_distance(order))))
        handoff_buffer = max(2, int(round(buffer * 0.6)))
        eta_min = to_dest + HANDOFF_MIN + handoff_buffer
        breakdown += [
            {"label": "骑手当前位置→顾客" + ("（路网）" if rider_pos else "（位置未上报，按商家位置）"), "minutes": to_dest},
            {"label": "交付与找址缓冲", "minutes": HANDOFF_MIN + handoff_buffer},
        ]
    else:
        # 待取餐或更早：骑手→商家 + 取餐 + 商家→顾客 + 缓冲
        rider_pos = fresh_rider_position(rider, current)
        to_shop = DEFAULT_RIDER_TO_SHOP
        shop_label = "骑手到店（默认估计）"
        if rider_pos and shop_pt:
            to_shop, _r = travel_minutes(rider_pos, shop_pt, now=current, model=model)
            shop_label = "骑手→商家（路网）"
            to_shop += PICKUP_SERVICE_MIN
        elif shop_pt:
            to_shop = DEFAULT_RIDER_TO_SHOP + PICKUP_SERVICE_MIN
        to_dest = 0
        if shop_pt and dest_pt:
            to_dest, _r2 = travel_minutes(shop_pt, dest_pt, now=current, model=model)
        elif _order_distance(order):
            to_dest = max(2, int(round(model["minutesPerKm"] * _order_distance(order))))
        eta_min = prep_remaining + to_shop + to_dest + HANDOFF_MIN + buffer
        breakdown += [
            {"label": shop_label, "minutes": to_shop},
            {"label": "商家→顾客（路网）", "minutes": to_dest},
            {"label": "交付与找址缓冲", "minutes": HANDOFF_MIN + buffer},
        ]

    eta_min = max(1, int(eta_min))
    eta_dt = current + timedelta(minutes=eta_min)
    risk, late = _risk_of(current, eta_dt, promised)
    over = max(0, int(round((eta_dt - promised).total_seconds() / 60.0)))
    base_info.update(
        {
            "etaMinutes": eta_min,
            "etaAt": eta_dt.strftime("%H:%M"),
            "etaDateTime": eta_dt,
            "promisedAt": promised.strftime("%H:%M"),
            "promisedDateTime": promised,
            "risk": risk,
            "riskText": {"normal": "准时", "warning": "超时预警", "overdue": "已超时"}[risk],
            "lateMinutes": late,
            "predictedOverMinutes": over,
            "breakdown": breakdown,
            "multiOrder": False,
        }
    )
    return base_info


def eta_text(info):
    """生成人类可读 ETA 文案。"""
    risk = info.get("risk", "normal")
    base = f"预计 {info.get('etaMinutes', 0)} 分钟送达（约 {info.get('etaAt', '--:--')}）"
    if risk == "overdue":
        late = info.get("lateMinutes") or info.get("predictedOverMinutes") or 0
        return f"{base} · 已超过承诺时间约 {late} 分钟"
    if risk == "warning":
        return f"{base} · 超时预警（承诺 {info.get('promisedAt', '--:--')}）"
    return base


# ---------------------------------------------------------------- 多单合并（顺路单）路线规划
def _plan_score(seq, order_ctx, start_pt, now, model):
    """评估一个顺序方案：返回 (score, timeline, per_order, polyline, totalKm, totalMin)。"""
    # 时间与位置从起点开始
    t = now
    cur_pt = start_pt
    total_km = 0.0
    total_min = 0
    lateness = 0.0
    per_order = {}
    timeline = []
    polyline = []

    for action, oid in seq:
        ctx = order_ctx[oid]
        target = ctx["shop_pt"] if action == "pickup" else ctx["dest_pt"]
        leg_min, route = travel_minutes(cur_pt, target, now=t, model=model)
        leg_km = route["distanceKm"] if route else (ctx["fallback_km"] if action == "dropoff" else 1.0)
        if route and route.get("polyline"):
            if not polyline:
                polyline.extend(route["polyline"])
            else:
                polyline.extend(route["polyline"][1:])
        elif cur_pt and target:
            polyline.extend([[cur_pt[0], cur_pt[1]], [target[0], target[1]]])
        t = t + timedelta(minutes=leg_min)
        total_km += leg_km
        total_min += leg_min
        wait = 0
        if action == "pickup":
            # 到达商家时若尚未出餐则等待
            ready_at = ctx["ready_at"]
            if ready_at and t < ready_at:
                wait = int(math.ceil((ready_at - t).total_seconds() / 60.0))
                t = t + timedelta(minutes=wait)
            t = t + timedelta(minutes=PICKUP_SERVICE_MIN)
            total_min += wait + PICKUP_SERVICE_MIN
        else:
            # 交付：历史基础缓冲（找址/交接）按模型 intercept 折算，减去已计入的取餐/交接
            overhead = ctx["drop_overhead"]
            t = t + timedelta(minutes=HANDOFF_MIN + overhead)
            total_min += HANDOFF_MIN + overhead
            promise = ctx["promised_at"]
            late = max(0.0, (t - promise).total_seconds() / 60.0)
            lateness += late
            info = per_order.get(oid)
            if info is not None:
                info.update(
                    {
                        "etaMinutes": max(1, int(round((t - now).total_seconds() / 60.0))),
                        "etaAt": t.strftime("%H:%M"),
                        "promisedAt": promise.strftime("%H:%M"),
                        "lateMinutes": int(round(late)),
                        "dropoffAt": t,
                    }
                )
        timeline.append(
            {
                "action": action,
                "orderId": oid,
                "orderNo": ctx["orderNo"],
                "label": ctx["shop_name"] if action == "pickup" else ctx["dest_label"],
                "address": ctx["shop_address"] if action == "pickup" else ctx["dest_address"],
                "lat": target[0] if target else None,
                "lng": target[1] if target else None,
                "legKm": round(leg_km, 2),
                "legMinutes": leg_min,
                "waitMinutes": wait,
                "arriveAt": t.strftime("%H:%M"),
            }
        )
        if action == "pickup":
            info = per_order.setdefault(
                oid,
                {
                    "orderId": oid,
                    "orderNo": ctx["orderNo"],
                    "pickedUp": True,
                    "etaMinutes": 0,
                    "etaAt": "",
                    "promisedAt": ctx["promised_at"].strftime("%H:%M"),
                },
            )
            info["pickupAt"] = t.strftime("%H:%M")
        cur_pt = target if target else cur_pt

    score = lateness * 3.0 + total_min + total_km * 0.6
    return score, timeline, per_order, polyline, total_km, total_min


def plan_rider_route(rider, orders, now=None, start_kind="auto"):
    """骑手多单合并配送规划（取餐→送达，带出餐时间窗与承诺时间）。

    返回：
      stops: 有序动作（pickup/dropoff）列表
      polyline: 整条路线折线
      orderEtas: {orderId: {etaMinutes, etaAt, promisedAt, risk, lateMinutes, breakdown}}
      totalKm / totalMinutes / summary
    """
    from .models import Order

    current = now or datetime.now()
    model = get_eta_model(current)
    orders = [o for o in orders if o.status in (Order.STATUS_READY, Order.STATUS_DELIVERING)]
    if not orders:
        return {
            "stops": [],
            "polyline": [],
            "orderEtas": {},
            "totalKm": 0,
            "totalMinutes": 0,
            "summary": "暂无进行中的配送订单",
            "model": model,
        }

    rider_pos = fresh_rider_position(rider, current)
    first_shop_pt = None
    for o in orders:
        s_pt, _d = _coords_of(o)
        if s_pt:
            first_shop_pt = s_pt
            break
    start_pt = rider_pos or first_shop_pt

    # 预计算每单的承诺时间与基础缓冲
    buffer_total = max(2, int(round(model["intercept"] - (DEFAULT_RIDER_TO_SHOP + PICKUP_SERVICE_MIN + HANDOFF_MIN))))
    order_ctx = {}
    order_list = []
    for o in orders:
        shop_pt, dest_pt = _coords_of(o)
        order_list.append(o.id)
        promised = _promised_at(o, current, model, shop_pt, dest_pt)
        # 单均分摊一部分基础缓冲：多单合并时共享等待时间，体现顺路单效率
        drop_overhead = max(0, int(round(buffer_total * (0.65 if len(orders) > 1 else 1.0))))
        order_ctx[o.id] = {
            "order": o,
            "orderNo": o.order_no,
            "shop_pt": shop_pt,
            "dest_pt": dest_pt,
            "shop_name": o.restaurant.name,
            "shop_address": o.restaurant.address,
            "dest_label": o.contact_name or "顾客",
            "dest_address": o.address_text,
            "ready_at": o.ready_at or current,
            "promised_at": promised,
            "drop_overhead": drop_overhead,
            "fallback_km": _order_distance(o) or 2.0,
            "need_pickup": o.status != Order.STATUS_DELIVERING,
        }

    # 生成任务序列：每单需要 pickup（未取餐）+ dropoff；已取餐只需 dropoff
    pairs = []
    for oid in order_list:
        if order_ctx[oid]["need_pickup"]:
            pairs.append(("pickup", oid))
        pairs.append(("dropoff", oid))

    # 坐标缺失的订单不参与顺序优化（放到最后，按距离估算）
    valid_ids = [oid for oid in order_list if order_ctx[oid]["shop_pt"] and order_ctx[oid]["dest_pt"]]
    fallback_ids = [oid for oid in order_list if oid not in valid_ids]

    best = None
    if valid_ids and start_pt:
        task_pairs = [p for p in pairs if p[1] in valid_ids]
        # 小规模：枚举所有合法取送顺序（取必须先于送）
        if len(valid_ids) <= 3:
            def _valid(perm):
                # 已取餐配送中的订单无需 pickup，视为已在手中
                picked = {oid for oid in valid_ids if not order_ctx[oid]["need_pickup"]}
                for action, oid in perm:
                    if action == "pickup":
                        picked.add(oid)
                    elif oid not in picked:
                        return False
                return True

            for perm in permutations(task_pairs):
                if not _valid(perm):
                    continue
                result = _plan_score(perm, order_ctx, start_pt, current, model)
                if best is None or result[0] < best[0]:
                    best = (result[0], list(perm), result)
                # 全排列上限：3 单最多 90 个合法顺序，性能可接受
        else:
            # 贪心插入（4 单及以上）：每次选择边际得分最小的合法动作
            remaining = set(valid_ids)
            picked = set()
            seq = []
            while remaining:
                candidates = []
                for oid in remaining:
                    if order_ctx[oid]["need_pickup"] and oid not in picked:
                        candidates.append(("pickup", oid))
                    if (not order_ctx[oid]["need_pickup"]) or oid in picked:
                        candidates.append(("dropoff", oid))
                if not candidates:
                    break
                best_c = None
                for cand in candidates:
                    trial = seq + [cand]
                    result = _plan_score(trial, order_ctx, start_pt, current, model)
                    key = (round(result[0], 4), result[5])
                    if best_c is None or key < best_c[0]:
                        best_c = (key, cand)
                if not best_c:
                    break
                seq.append(best_c[1])
                action_c, oid_c = best_c[1]
                if action_c == "pickup":
                    picked.add(oid_c)
                else:
                    picked.discard(oid_c)
                    remaining.discard(oid_c)
            result = _plan_score(seq, order_ctx, start_pt, current, model)
            best = (result[0], seq, result)
    else:
        best = (0.0, [], (0.0, [], {}, [], 0.0, 0))

    _score, seq, result = best
    _score, timeline, per_order, polyline, total_km, total_min = result

    # 坐标缺失订单：追加估算 ETA
    for oid in fallback_ids:
        ctx = order_ctx[oid]
        km = ctx["fallback_km"]
        eta_min = max(2, int(round(model["minutesPerKm"] * km + model["intercept"] * 0.5)))
        eta_dt = current + timedelta(minutes=total_min + eta_min)
        late = max(0, int(round((eta_dt - ctx["promised_at"]).total_seconds() / 60.0)))
        per_order[oid] = {
            "orderId": oid,
            "orderNo": ctx["orderNo"],
            "etaMinutes": total_min + eta_min,
            "etaAt": eta_dt.strftime("%H:%M"),
            "promisedAt": ctx["promised_at"].strftime("%H:%M"),
            "lateMinutes": late,
            "dropoffAt": eta_dt,
            "missingCoords": True,
        }
        timeline.append(
            {
                "action": "dropoff",
                "orderId": oid,
                "orderNo": ctx["orderNo"],
                "label": ctx["dest_label"],
                "address": ctx["dest_address"],
                "lat": None,
                "lng": None,
                "legKm": round(km, 2),
                "legMinutes": eta_min,
                "waitMinutes": 0,
                "arriveAt": eta_dt.strftime("%H:%M"),
            }
        )
        total_km += km
        total_min += eta_min

    # 完善每单信息：风险与第几站
    order_etas = {}
    drop_index = 0
    total_drops = sum(1 for a, _ in seq if a == "dropoff")
    for action, oid in seq:
        if action == "dropoff":
            drop_index += 1
            info = per_order.get(oid, {})
            eta_dt = info.get("dropoffAt") or (current + timedelta(minutes=info.get("etaMinutes", 0)))
            promised = order_ctx[oid]["promised_at"]
            risk, late_now = _risk_of(current, eta_dt, promised)
            over = max(0, info.get("lateMinutes", 0))
            order_etas[oid] = {
                "orderId": oid,
                "orderNo": order_ctx[oid]["orderNo"],
                "etaMinutes": info.get("etaMinutes", 0),
                "etaAt": info.get("etaAt", ""),
                "promisedAt": promised.strftime("%H:%M"),
                "risk": risk,
                "lateMinutes": over if risk == "overdue" else 0,
                "lateNowMinutes": late_now,
                "routeIndex": drop_index,
                "routeTotal": total_drops,
                "breakdown": [
                    {"label": "多单合并路网规划", "minutes": info.get("etaMinutes", 0)},
                    {"label": "预计送达", "minutes": info.get("etaMinutes", 0)},
                ],
            }
    for oid in fallback_ids:
        info = per_order.get(oid, {})
        eta_dt = current + timedelta(minutes=info.get("etaMinutes", 0))
        promised = order_ctx[oid]["promised_at"]
        risk, late_now = _risk_of(current, eta_dt, promised)
        drop_index += 1
        order_etas[oid] = {
            "orderId": oid,
            "orderNo": order_ctx[oid]["orderNo"],
            "etaMinutes": info.get("etaMinutes", 0),
            "etaAt": info.get("etaAt", ""),
            "promisedAt": promised.strftime("%H:%M"),
            "risk": risk,
            "lateMinutes": info.get("lateMinutes", 0) if risk == "overdue" else 0,
            "lateNowMinutes": late_now,
            "routeIndex": drop_index,
            "routeTotal": total_drops + len(fallback_ids),
        }

    # 组装前端展示 stops（附带单号等）
    stops = []
    for idx, step in enumerate(timeline, start=1):
        step = dict(step)
        step["seq"] = idx
        step["orderNo"] = order_ctx[step["orderId"]]["orderNo"]
        stops.append(step)

    summary = (
        f"{len(orders)} 单合并配送，共 {len([s for s in stops if s['action'] == 'pickup'])} 次取餐、"
        f"{len([s for s in stops if s['action'] == 'dropoff'])} 次送达，全程约 {round(total_km, 1)} 公里 / {total_min} 分钟"
    )
    return {
        "stops": stops,
        "polyline": [[round(p[0], 6), round(p[1], 6)] for p in polyline],
        "orderEtas": order_etas,
        "totalKm": round(total_km, 2),
        "totalMinutes": total_min,
        "summary": summary,
        "startPoint": [start_pt[0], start_pt[1]] if start_pt else None,
        "model": model,
    }


# ---------------------------------------------------------------- 订单地图数据
def order_map_payload(order, now=None):
    """订单地图：商家位置、顾客地址、骑手实时位置、轨迹与路线折线。"""
    from .models import Order, RiderLocation

    current = now or datetime.now()
    shop = order.restaurant
    rider = order.rider
    shop_pt, dest_pt = _coords_of(order)
    info = order_eta_info(order, current)
    shop_payload = {
        "name": shop.name,
        "address": shop.address,
        "phone": shop.phone,
        "lat": shop.lat,
        "lng": shop.lng,
    }
    dest_payload = {
        "address": order.address_text,
        "contactName": order.contact_name,
        "contactPhone": order.contact_phone,
        "lat": order.lat,
        "lng": order.lng,
    }

    rider_pos = fresh_rider_position(rider, current, minutes=15) if rider else None
    track = []
    if rider and order.status in (Order.STATUS_DELIVERING, Order.STATUS_DELIVERED, Order.STATUS_SETTLED, Order.STATUS_REVIEWED):
        rows = list(
            RiderLocation.objects.filter(order=order)
            .order_by("-id")
            .values_list("lat", "lng", "created_at")[:40]
        )
        rows.reverse()
        track = [
            {"lat": lat, "lng": lng, "createdAt": ts.strftime("%H:%M:%S") if ts else ""}
            for lat, lng, ts in rows
        ]
        if rider_pos is None and rows:
            rider_pos = (rows[-1][0], rows[-1][1])

    rider_payload = None
    if rider is not None:
        rider_payload = {
            "id": rider.id,
            "name": rider.real_name,
            "phone": rider.user.phone if rider.user_id else "",
            "lat": rider_pos[0] if rider_pos else None,
            "lng": rider_pos[1] if rider_pos else None,
            "online": rider.online,
            "ratingAvg": rider.rating_avg,
            "positionFresh": rider_pos is not None,
            "updatedAt": (
                rider.last_location_at.strftime("%H:%M:%S")
                if rider_pos and rider.last_location_at
                else (track[-1]["createdAt"] if track else "")
            ),
        }

    active = [Order.STATUS_PAID, Order.STATUS_ACCEPTED, Order.STATUS_PREPARING, Order.STATUS_READY, Order.STATUS_DELIVERING]
    polyline = []
    route = None
    if rider is not None and order.status in active:
        active_orders = active_rider_orders(rider, current)
        if not any(o.id == order.id for o in active_orders):
            active_orders.append(order)
        if len(active_orders) > 1:
            plan = plan_rider_route(rider, active_orders, current)
            polyline = plan["polyline"]
            if plan["orderEtas"].get(order.id):
                info = {**info, **{k: v for k, v in plan["orderEtas"][order.id].items() if k in ("etaMinutes", "etaAt", "promisedAt", "risk", "lateMinutes", "routeIndex", "routeTotal", "multiOrder")}}
                info["riskText"] = {"normal": "准时", "warning": "超时预警", "overdue": "已超时"}.get(info.get("risk", "normal"), "准时")
                info["etaDateTime"] = current + timedelta(minutes=info.get("etaMinutes", 0))
                info["multiOrder"] = True
            route = {
                "stops": plan["stops"],
                "totalKm": plan["totalKm"],
                "totalMinutes": plan["totalMinutes"],
                "summary": plan["summary"],
            }
        elif order.status == Order.STATUS_DELIVERING:
            start = rider_pos or shop_pt
            seg = route_between(start, dest_pt) if start and dest_pt else None
            polyline = seg["polyline"] if seg else ([[p[0], p[1]] for p in [shop_pt, dest_pt] if p])
        else:
            segs = []
            if rider_pos and shop_pt:
                r1 = route_between(rider_pos, shop_pt)
                if r1:
                    segs.extend(r1["polyline"])
            r2 = route_between(shop_pt, dest_pt) if shop_pt and dest_pt else None
            if r2:
                segs.extend(r2["polyline"] if not segs else r2["polyline"][1:])
            polyline = segs
    elif shop_pt and dest_pt:
        seg = route_between(shop_pt, dest_pt)
        polyline = seg["polyline"] if seg else [[shop_pt[0], shop_pt[1]], [dest_pt[0], dest_pt[1]]]

    risk_text = {"normal": "准时", "warning": "超时预警", "overdue": "已超时"}.get(info.get("risk", "normal"), "准时")
    return {
        "shop": shop_payload,
        "destination": dest_payload,
        "rider": rider_payload,
        "track": track,
        "polyline": polyline,
        "route": route,
        "eta": {
            "etaMinutes": info.get("etaMinutes", 0),
            "etaAt": info.get("etaAt", ""),
            "etaText": eta_text(info),
            "promisedAt": info.get("promisedAt", ""),
            "risk": info.get("risk", "normal"),
            "riskText": risk_text,
            "lateMinutes": info.get("lateMinutes", 0),
            "predictedOverMinutes": info.get("predictedOverMinutes", 0),
            "breakdown": info.get("breakdown", []),
            "distanceKm": info.get("distanceKm"),
            "multiOrder": info.get("multiOrder", False),
            "routeIndex": info.get("routeIndex"),
            "routeTotal": info.get("routeTotal"),
            "model": info.get("model", {}),
        },
        "polylineSource": "road_astar",
    }


# ---------------------------------------------------------------- 预测记录与误差评估
def record_prediction(order, now=None):
    """为订单记录/刷新一次 ETA 预测（派单、取餐等节点调用）。"""
    from .models import DeliveryPrediction

    current = now or datetime.now()
    info = order_eta_info(order, current, use_multi=False)
    if not info.get("etaMinutes"):
        return None
    predicted_dt = current + timedelta(minutes=info["etaMinutes"])
    rider_name = order.rider.real_name if order.rider_id else ""
    obj, _ = DeliveryPrediction.objects.update_or_create(
        order=order,
        defaults={
            "predicted_minutes": info["etaMinutes"],
            "predicted_deliver_at": predicted_dt,
            "rider_name": rider_name,
        },
    )
    return obj


def finalize_prediction(order, delivered_at=None):
    """订单送达时回填实际耗时与误差。"""
    from .models import DeliveryPrediction

    current = delivered_at or order.delivered_at or datetime.now()
    pred = DeliveryPrediction.objects.filter(order=order).first()
    if pred is None:
        return None
    err = int(round((current - pred.predicted_deliver_at).total_seconds() / 60.0))
    actual = int(round((current - pred.created_at).total_seconds() / 60.0))
    pred.actual_minutes = max(0, actual)
    pred.actual_delivered_at = current
    pred.error_minutes = err
    pred.save(update_fields=["actual_minutes", "actual_delivered_at", "error_minutes", "updated_at"])
    return pred


def _metrics(errors, actuals):
    if not errors:
        return {
            "samples": 0,
            "maeMinutes": 0.0,
            "rmseMinutes": 0.0,
            "mapePercent": 0.0,
            "biasMinutes": 0.0,
            "within5Rate": 0.0,
            "within10Rate": 0.0,
        }
    n = len(errors)
    abs_err = [abs(e) for e in errors]
    mae = sum(abs_err) / n
    rmse = math.sqrt(sum(e * e for e in errors) / n)
    mape = sum(abs(e) / max(1.0, a) for e, a in zip(errors, actuals)) / n * 100.0
    bias = sum(e for e in errors) / n
    return {
        "samples": n,
        "maeMinutes": round(mae, 2),
        "rmseMinutes": round(rmse, 2),
        "mapePercent": round(mape, 1),
        "biasMinutes": round(bias, 2),
        "within5Rate": round(sum(1 for e in abs_err if e <= 5) / n * 100.0, 1),
        "within10Rate": round(sum(1 for e in abs_err if e <= 10) / n * 100.0, 1),
    }


def evaluation_report(days=30, now=None):
    """预测误差评估：历史回放（近 N 天已完成订单）+ 在线预测记录。"""
    from .models import DeliveryPrediction, Order

    current = now or datetime.now()
    since = current - timedelta(days=days)
    model = get_eta_model(current)

    back_errors, back_actuals = [], []
    bucket_defs = [(0.0, 1.0, "0-1 公里"), (1.0, 2.0, "1-2 公里"), (2.0, 3.0, "2-3 公里"), (3.0, 999.0, "3 公里以上")]
    bucket_errors = {label: [] for _lo, _hi, label in bucket_defs}
    rows = list(
        Order.objects.filter(
            status__in=[Order.STATUS_DELIVERED, Order.STATUS_SETTLED, Order.STATUS_REVIEWED],
            ready_at__isnull=False,
            delivered_at__isnull=False,
            ready_at__gte=since,
        )
        .select_related("restaurant")
        .order_by("-delivered_at")[:800]
    )
    for o in rows:
        shop_pt, dest_pt = _coords_of(o)
        actual = (o.delivered_at - o.ready_at).total_seconds() / 60.0
        if actual < 1 or actual > 150:
            continue
        travel = 0
        km = None
        if shop_pt and dest_pt:
            travel, route = travel_minutes(shop_pt, dest_pt, now=o.ready_at, model=model)
            km = route["distanceKm"] if route else None
        elif _order_distance(o):
            km = _order_distance(o)
            travel = max(2, int(round(model["minutesPerKm"] * km)))
        predicted = model["intercept"] + travel
        err = actual - predicted
        back_errors.append(err)
        back_actuals.append(actual)
        if km is not None:
            for lo, hi, label in bucket_defs:
                if lo <= km < hi:
                    bucket_errors[label].append(err)
                    break

    online = list(
        DeliveryPrediction.objects.filter(
            error_minutes__isnull=False, actual_delivered_at__gte=since
        ).values_list("error_minutes", "actual_minutes")
    )
    online_errors = [float(e) for e, _a in online]
    online_actuals = [float(a or 1) for _e, a in online]

    buckets = []
    for _lo, _hi, label in bucket_defs:
        errs = bucket_errors[label]
        buckets.append(
            {
                "label": label,
                "samples": len(errs),
                "maeMinutes": round(sum(abs(e) for e in errs) / len(errs), 2) if errs else 0.0,
            }
        )

    return {
        "days": days,
        "model": model,
        "backtest": _metrics(back_errors, back_actuals),
        "online": _metrics(online_errors, online_actuals),
        "byDistance": buckets,
        "note": "backtest 为近 %d 天已完成订单的模型回放误差（预测=基础耗时+路网时长），online 为上线后逐单预测记录的实际误差。" % days,
    }
