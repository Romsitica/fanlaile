"""阶段 8 AI：智能推荐（店铺页「为你推荐」）。

本地可解释的混合推荐：
- 用户历史订单的菜品品类偏好（全站历史）；
- 同店菜品搭配共现（用户在本店点过的菜，其他订单里常一起出现的菜）；
- 本店近 30 天销量 + 累计销量热度；
- 冷启动（无历史 / 未登录）：按店铺热度与限时优惠推荐；
每条推荐都附带可读的推荐理由。
"""
from datetime import datetime, timedelta

from django.db.models import Sum

from .auth import api, current_user, ok
from .models import Order, OrderItem, Restaurant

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
    ordered_here_ids = set()
    co_counts = {}
    personalized = False

    if user is not None and user.role == "customer":
        history = OrderItem.objects.filter(
            order__user=user, order__status__in=REVENUE_STATUSES
        ).select_related("dish")
        has_history = False
        for item in history:
            has_history = True
            dish = item.dish
            if dish is not None and dish.category_id:
                cat_counts[dish.category_id] = cat_counts.get(dish.category_id, 0) + item.quantity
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
    scored = []
    for dish in dishes:
        score = 0.0
        reasons = []
        pop30 = recent.get(dish.id, 0)
        if pop30 > 0:
            score += min(3.0, pop30 * 0.35)
            if pop30 >= 3:
                reasons.append((2.5, f"本店近 30 天售出 {pop30} 份"))
        if dish.sales > 0:
            score += min(1.5, dish.sales * 0.05)
            if dish.sales >= 5 and pop30 < 3:
                reasons.append((1.0, f"本店累计售出 {dish.sales} 份"))
        if dish.category_id in cat_counts and max_cat:
            ratio = cat_counts[dish.category_id] / max_cat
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
