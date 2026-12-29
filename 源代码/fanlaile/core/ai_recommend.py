"""阶段 8 AI：智能推荐（店铺页「为你推荐」）。

本地可解释的混合推荐：
- 用户历史订单的菜品品类偏好（全站历史）；
- 同店菜品搭配共现（用户在本店点过的菜，其他订单里常一起出现的菜）；
- 本店近 30 天销量 + 累计销量热度；
- 冷启动（无历史 / 未登录）：按店铺热度与限时优惠推荐；
每条推荐都附带可读的推荐理由。
"""
from collections import Counter
from datetime import datetime, timedelta
from math import log1p
from statistics import median

from django.db.models import Avg, Sum, Q

from .auth import ApiError, api, body, current_user, ok
from .models import Order, OrderItem, Restaurant, ShopInterest
from .pricing import distance_km

REVENUE_STATUSES = (Order.STATUS_SETTLED, Order.STATUS_REVIEWED)
RECOMMEND_LIMIT = 3


@api(methods=("GET",), auth=False)
def shop_recommend(request, shop_id):
    """店铺详情页「为你推荐」：返回 3 道在售菜品与推荐理由（登录后自动个性化）。"""
    shop = Restaurant.objects.filter(id=shop_id, status=Restaurant.STATUS_APPROVED).first()
    if shop is None:
        return ok(dishes=[], personalized=False, summary="店铺不存在或暂未营业")

    dishes = list(
        shop.dishes.filter(status="on", sold_out=False, stock__gt=0)
        .select_related("category")
        .order_by("id")
    )
    if not dishes:
        return ok(dishes=[], personalized=False, summary="本店暂无在售菜品")

    dish_ids = [d.id for d in dishes]
    dish_by_id = {d.id: d for d in dishes}
    dish_by_name = {d.name: d for d in dishes}
    today = datetime.now().date()
    since = today - timedelta(days=29)

    # 本店近 30 天已结算订单的菜品销量
    recent = {
        row["dish_id"]: row["qty"] or 0
        for row in OrderItem.objects.filter(
            order__restaurant=shop,
            order__status__in=REVENUE_STATUSES,
            order__created_at__date__gte=since,
            dish_id__in=dish_ids,
        )
        .values("dish_id")
        .annotate(qty=Sum("quantity"))
    }

    user = current_user(request)
    cat_counts = {}
    prices = []
    ordered_here_ids = set()
    co_counts = {}
    personalized = False

    if user is not None and user.role == "customer":
        history = OrderItem.objects.filter(
            order__user=user, order__status__in=REVENUE_STATUSES
        ).select_related("dish__category")
        has_history = False
        for item in history:
            has_history = True
            prices.append(item.unit_price_cents)
            dish = item.dish
            if dish is not None and dish.category_id:
                category = dish.category.name
                cat_counts[category] = cat_counts.get(category, 0) + item.quantity
        personalized = has_history

        # 用户在本店点过的订单
        my_shop_order_ids = list(
            Order.objects.filter(
                user=user, restaurant=shop, status__in=REVENUE_STATUSES
            )
            .order_by("-created_at")
            .values_list("id", flat=True)[:50]
        )
        if my_shop_order_ids:
            my_shop_items = OrderItem.objects.filter(order_id__in=my_shop_order_ids)
            for item in my_shop_items:
                if item.dish_id in dish_ids:
                    ordered_here_ids.add(item.dish_id)
                elif item.dish_name in dish_by_name:
                    ordered_here_ids.add(dish_by_name[item.dish_name].id)
            # 同单共现：本店其他订单里和用户点过的菜一起出现的菜品
            if ordered_here_ids:
                co_order_ids = list(
                    OrderItem.objects.filter(
                        order__restaurant=shop,
                        order__status__in=REVENUE_STATUSES,
                        dish_id__in=ordered_here_ids,
                    )
                    .values_list("order_id", flat=True)
                    .distinct()[:200]
                )
                for item in OrderItem.objects.filter(order_id__in=co_order_ids).exclude(
                    dish_id__in=ordered_here_ids
                ):
                    target = dish_by_id.get(item.dish_id) or dish_by_name.get(item.dish_name)
                    if target is None or target.id in ordered_here_ids:
                        continue
                    co_counts[target.id] = co_counts.get(target.id, 0) + item.quantity

    max_cat = max(cat_counts.values()) if cat_counts else 0
    budget = median(prices) if prices else 0
    scored = []
    for dish in dishes:
        score = 0.0
        reasons = []
        if budget and abs(dish.price_cents - budget) <= budget * .2:
            score += .8
            reasons.append((.8, "符合你常点的价位"))
        pop30 = recent.get(dish.id, 0)
        if pop30 > 0:
            score += min(3.0, pop30 * 0.35)
            if pop30 >= 3:
                reasons.append((2.5, f"本店近 30 天售出 {pop30} 份"))
        if dish.sales > 0:
            score += min(1.5, dish.sales * 0.05)
            if dish.sales >= 5 and pop30 < 3:
                reasons.append((1.0, f"本店累计售出 {dish.sales} 份"))
        if dish.category_id and dish.category.name in cat_counts and max_cat:
            ratio = cat_counts[dish.category.name] / max_cat
            score += 1.8 * ratio
            reasons.append((1.6 * ratio, f"你常点「{dish.category.name}」类"))
        if dish.id in ordered_here_ids:
            score += 1.0
            reasons.append((1.2, "你点过的熟悉味道"))
        if dish.id in co_counts:
            score += min(3.2, 2.0 + 0.4 * co_counts[dish.id])
            reasons.append((3.0, "和你常点的菜经常一起点"))
        if dish.origin_price_cents and dish.origin_price_cents > dish.price_cents:
            score += 0.3
            reasons.append((0.4, "限时优惠中"))
        if not reasons:
            reasons.append((0.1, "店长推荐"))
        reason = max(reasons, key=lambda item: item[0])[1]
        scored.append((score, pop30, dish.sales, dish, reason))

    scored.sort(key=lambda item: (-item[0], -item[1], -item[2], item[3].id))
    result = []
    for score, _, _, dish, reason in scored[:RECOMMEND_LIMIT]:
        data = dish.to_dict()
        data["reason"] = reason
        data["score"] = round(score, 2)
        result.append(data)

    summary = (
        "根据你的口味历史与点单记录，为你精选这几道菜"
        if personalized
        else "新客推荐：按本店热销与人气精选"
    )
    return ok(dishes=result, personalized=personalized, summary=summary)


@api(methods=("POST",), auth=True, roles=("customer",))
def interest(request, shop_id):
    shop = Restaurant.objects.filter(pk=shop_id, status="approved").first()
    if not shop:
        raise ApiError("店铺不存在", status=404)
    data = body(request)
    if "favorite" in data:
        if not isinstance(data["favorite"], bool):
            raise ApiError("收藏状态无效")
        changes = {"favorite": data["favorite"]}
    else:
        changes = {"last_view": datetime.now()}
    row, _ = ShopInterest.objects.update_or_create(
        user=request.user_obj, restaurant=shop, defaults=changes
    )
    return ok(favorite=row.favorite)


def meal(hour):
    return 0 if hour < 10 else 1 if hour < 15 else 2 if hour < 21 else 3


def shop_score(shop, sales, visits, tastes, period, budget, now, interest=None, location=None):
    signals = []
    if sales:
        signals.append((min(2, log1p(sales) * .45), f"近30天售出 {sales} 份"))
    if visits[shop.id]:
        signals.append((min(3, visits[shop.id] * 1.5), "你点过的店"))
    if tastes[shop.category]:
        signals.append((2 * tastes[shop.category] / max(tastes.values()), f"常点{shop.category}"))
    if period[shop.id]:
        signals.append((1.6, "这个时段你点过"))
    if budget and shop.mean_price and abs(shop.mean_price - budget) <= budget * .25:
        signals.append((.9, "符合常点价位"))
    if interest:
        if interest.favorite:
            signals.append((4, "已收藏"))
        if interest.last_view and interest.last_view >= now - timedelta(days=7):
            signals.append((.6, "最近浏览"))
    if location and shop.lat is not None and shop.lng is not None:
        km = distance_km(*location, shop.lat, shop.lng)
        if km <= 3:
            signals.append((1.2 / (1 + km), f"距上次收货地约 {km:.1f} km"))
    if shop.created_at >= now - timedelta(days=14) and not sales:
        signals.append((1.3, "新店尝鲜"))
    signals.sort(reverse=True)
    return sum(s for s, _ in signals), " · ".join(r for _, r in signals[:2]) or "探索更多好店"


def diversify(shops):
    """保留前两家。前三家同类时，将第一家不同品类的店提到第三位。"""
    if len(shops) > 3 and len({s.category for s in shops[:3]}) == 1:
        for i, shop in enumerate(shops[3:], 3):
            if shop.category != shops[0].category:
                shops.insert(2, shops.pop(i))
                break
    return shops


def rank_shops(request, qs):
    now = datetime.now()
    user = current_user(request)
    visits, tastes, period = Counter(), Counter(), Counter()
    prices, interests, location = [], {}, None
    if user and user.role == "customer":
        interests = {i.restaurant_id: i for i in ShopInterest.objects.filter(user=user)}
        orders = Order.objects.filter(user=user, status__in=REVENUE_STATUSES).select_related(
            "restaurant"
        ).order_by("-created_at")[:100]
        for order in orders:
            visits[order.restaurant_id] += 1
            tastes[order.restaurant.category] += 1
            if meal(order.created_at.hour) == meal(now.hour):
                period[order.restaurant_id] += 1
            if not location and order.lat is not None and order.lng is not None:
                location = (order.lat, order.lng)
        prices = list(OrderItem.objects.filter(order__in=orders).values_list("unit_price_cents", flat=True))
    budget = median(prices) if prices else 0
    sales = dict(OrderItem.objects.filter(
        order__status__in=REVENUE_STATUSES, order__created_at__gte=now - timedelta(days=30)
    ).order_by().values_list("order__restaurant_id").annotate(qty=Sum("quantity")))
    shops = qs.annotate(mean_price=Avg("dishes__price_cents", filter=Q(
        dishes__status="on", dishes__sold_out=False, dishes__stock__gt=0
    )))
    ranked = []
    mode = request.GET.get("sort")
    for shop in shops:
        row = interests.get(shop.id)
        if mode == "favorites" and not (row and row.favorite):
            continue
        qty = sales.get(shop.id, 0)
        score, reason = shop_score(shop, qty, visits, tastes, period, budget, now, row, location)
        if mode == "sales":
            score, reason = qty, f"近30天售出 {qty} 份"
        if shop.mean_price is None:
            reason = "暂无可点菜品"
        ranked.append((shop.mean_price is None, -score, shop.id, shop, reason))
    ranked.sort()
    reasons = {shop.id: reason for _, _, _, shop, reason in ranked}
    available = [shop for unavailable, _, _, shop, _ in ranked if not unavailable]
    if mode not in ("sales", "favorites"):
        diversify(available)
    available.extend(shop for unavailable, _, _, shop, _ in ranked if unavailable)
    return [dict(shop.to_dict(), reason=reasons[shop.id]) for shop in available[:100]]
