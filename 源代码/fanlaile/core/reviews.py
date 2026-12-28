"""订单评价：提交/修改/删除、商家与骑手评分聚合、AI 情感分析与口碑摘要接口。"""
from datetime import datetime

from django.db import transaction
from django.db.models import Avg, Count

from .ai_sentiment import analyze_text, build_reputation
from .auth import ApiError, api, body, need_str, ok, to_int
from .models import Order, OrderEvent, Restaurant, Review


def _actor_name(user):
    return user.real_name or user.nickname or user.phone


MAX_REVIEW_IMAGES = 9


def _clean_review_images(data):
    """校验评价图片列表：最多 9 张，仅允许本站上传或 http(s) 图片地址。"""
    raw = data.get("images")
    if raw in (None, ""):
        return []
    if not isinstance(raw, list):
        raise ApiError("评价图片格式不正确")
    if len(raw) > MAX_REVIEW_IMAGES:
        raise ApiError(f"最多上传 {MAX_REVIEW_IMAGES} 张评价图片")
    cleaned = []
    for item in raw:
        if not isinstance(item, str):
            raise ApiError("评价图片地址不合法")
        url = item.strip()
        if not url:
            continue
        if not (url.startswith("/fanlaile/media/") or url.startswith("https://") or url.startswith("http://")):
            raise ApiError("评价图片地址不合法")
        if url not in cleaned:
            cleaned.append(url)
    return cleaned


def _recalc_shop(shop):
    agg = shop.reviews.aggregate(avg=Avg("restaurant_rating"), cnt=Count("id"))
    shop.rating_avg = round(agg["avg"] or 0, 2)
    shop.rating_count = agg["cnt"] or 0
    shop.save(update_fields=["rating_avg", "rating_count", "updated_at"])


def _recalc_rider(rider):
    if rider is None:
        return
    agg = rider.reviews.aggregate(avg=Avg("rider_rating"), cnt=Count("rider_rating"))
    rider.rating_avg = round(agg["avg"] or 0, 2)
    rider.rating_count = agg["cnt"] or 0
    rider.save(update_fields=["rating_avg", "rating_count", "updated_at"])


@api(methods=("POST",), auth=True, roles=("customer",))
def submit_review(request, order_id):
    """提交或修改评价：仅本人、已结算订单；自动重算评分与 AI 情感分析。"""
    data = body(request)
    restaurant_rating = to_int(data.get("restaurantRating"), "restaurantRating", minimum=1, maximum=5)
    raw_rider = data.get("riderRating")
    rider_rating = None
    if raw_rider not in (None, ""):
        rider_rating = to_int(raw_rider, "riderRating", minimum=1, maximum=5)
    content = need_str(data, "content", max_length=500, required=False)
    images = _clean_review_images(data) if "images" in data else None

    with transaction.atomic():
        order = (
            Order.objects.select_for_update()
            .select_related("restaurant", "rider", "rider__user")
            .filter(id=order_id, user=request.user_obj)
            .first()
        )
        if order is None:
            raise ApiError("订单不存在", status=404)
        if order.status not in (Order.STATUS_SETTLED, Order.STATUS_REVIEWED):
            raise ApiError("订单结算后才能评价")
        if rider_rating and not order.rider_id:
            rider_rating = None

        analysis = analyze_text(content)
        review = Review.objects.filter(order=order).first()
        is_update = review is not None
        if review is None:
            review = Review(order=order)
        if "anonymous" in data:
            review.anonymous = data.get("anonymous") in (True, 1, "1", "true", "True", "yes")
        if images is not None:
            review.images = images
        elif review is None:
            review.images = []
        review.user = request.user_obj
        review.restaurant = order.restaurant
        review.rider = order.rider
        review.restaurant_rating = restaurant_rating
        review.rider_rating = rider_rating
        review.content = content
        review.sentiment = analysis["sentiment"]
        review.sentiment_score = analysis["score"]
        review.aspects = analysis["aspects"]
        review.keywords = analysis["keywords"]
        review.save()

        _recalc_shop(order.restaurant)
        _recalc_rider(order.rider)

        sentiment_text = Review.SENTIMENT_TEXT.get(analysis["sentiment"], analysis["sentiment"])
        if order.status == Order.STATUS_SETTLED:
            prev = order.status
            order.status = Order.STATUS_REVIEWED
            order.save(update_fields=["status", "updated_at"])
            OrderEvent.objects.create(
                order=order,
                action="订单评价",
                from_status=prev,
                to_status=Order.STATUS_REVIEWED,
                actor_role=request.user_obj.role,
                actor_name=_actor_name(request.user_obj),
                note=f"商家 {restaurant_rating} 星"
                + (f" / 骑手 {rider_rating} 星" if rider_rating else "")
                + f"（AI 情感：{sentiment_text}）",
            )
        elif is_update:
            OrderEvent.objects.create(
                order=order,
                action="修改评价",
                from_status=order.status,
                to_status=order.status,
                actor_role=request.user_obj.role,
                actor_name=_actor_name(request.user_obj),
                note=f"商家 {restaurant_rating} 星（AI 情感：{sentiment_text}）",
            )
    return ok(review=review.to_dict(), order=order.to_dict())


@api(methods=("POST",), auth=True, roles=("customer",))
def delete_review(request, order_id):
    """删除自己的评价：评分重算，订单退回「已结算」可重新评价。"""
    with transaction.atomic():
        order = (
            Order.objects.select_for_update()
            .select_related("restaurant", "rider", "rider__user")
            .filter(id=order_id, user=request.user_obj)
            .first()
        )
        if order is None:
            raise ApiError("订单不存在", status=404)
        review = Review.objects.filter(order=order).first()
        if review is None:
            raise ApiError("该订单还没有评价", status=404)
        review.delete()
        _recalc_shop(order.restaurant)
        _recalc_rider(order.rider)
        prev = order.status
        order.status = Order.STATUS_SETTLED
        order.save(update_fields=["status", "updated_at"])
        OrderEvent.objects.create(
            order=order,
            action="删除评价",
            from_status=prev,
            to_status=Order.STATUS_SETTLED,
            actor_role=request.user_obj.role,
            actor_name=_actor_name(request.user_obj),
            note="用户删除评价",
        )
    return ok(order=order.to_dict())


@api(methods=("GET",), auth=True, roles=("merchant",))
def merchant_reviews(request):
    """商家查看本店评价与 AI 口碑摘要。"""
    shop = Restaurant.objects.filter(owner=request.user_obj).first()
    if shop is None:
        raise ApiError("尚未提交饭店认证资料", status=404)
    qs = (
        shop.reviews.select_related("user", "rider", "order")
        .prefetch_related("order__items")
        .order_by("-created_at")[:100]
    )
    return ok(reputation=build_reputation(shop), reviews=[review.to_dict() for review in qs])


@api(methods=("POST",), auth=True, roles=("merchant",))
def reply_review(request, review_id):
    """商家回复本店评价（传空字符串可清除回复）。"""
    shop = Restaurant.objects.filter(owner=request.user_obj).first()
    if shop is None:
        raise ApiError("尚未提交饭店认证资料", status=404)
    data = body(request)
    reply = need_str(data, "reply", max_length=300, required=False)
    review = Review.objects.select_related("restaurant", "user", "rider", "order").filter(
        id=review_id, restaurant=shop
    ).first()
    if review is None:
        raise ApiError("评价不存在", status=404)
    review.merchant_reply = reply
    review.replied_at = datetime.now() if reply else None
    review.save(update_fields=["merchant_reply", "replied_at", "updated_at"])
    return ok(review=review.to_dict())


@api(methods=("GET",))
def shop_reviews(request, shop_id):
    """店铺评价（公开）：支持 sentiment 筛选、排序与分页，返回完整口碑摘要。"""
    shop = Restaurant.objects.filter(id=shop_id, status=Restaurant.STATUS_APPROVED).first()
    if shop is None:
        raise ApiError("店铺不存在或暂未营业", status=404)
    sentiment = (request.GET.get("filter") or "all").strip()
    if sentiment not in ("positive", "neutral", "negative"):
        sentiment = "all"
    sort = (request.GET.get("sort") or "latest").strip()
    if sort not in ("latest", "rating_desc", "rating_asc"):
        sort = "latest"
    try:
        limit = int(request.GET.get("limit", 8))
    except (TypeError, ValueError):
        limit = 8
    try:
        offset = int(request.GET.get("offset", 0))
    except (TypeError, ValueError):
        offset = 0
    limit = max(1, min(50, limit))
    offset = max(0, offset)

    base_qs = shop.reviews.select_related("user", "rider", "order").prefetch_related("order__items")
    qs = base_qs
    if sentiment != "all":
        qs = qs.filter(sentiment=sentiment)
    if sort == "rating_desc":
        ordering = ["-restaurant_rating", "-created_at"]
    elif sort == "rating_asc":
        ordering = ["restaurant_rating", "-created_at"]
    else:
        ordering = ["-created_at"]
    filtered_total = qs.count()
    rows = list(qs.order_by(*ordering)[offset : offset + limit])
    return ok(
        reputation=build_reputation(shop),
        reviews=[review.to_dict() for review in rows],
        total=base_qs.count(),
        filteredTotal=filtered_total,
        hasMore=offset + len(rows) < filtered_total,
        filter=sentiment,
        sort=sort,
        limit=limit,
        offset=offset,
    )


@api(methods=("GET",))
def shop_reputation(request, shop_id):
    shop = Restaurant.objects.filter(id=shop_id, status=Restaurant.STATUS_APPROVED).first()
    if shop is None:
        raise ApiError("店铺不存在或暂未营业", status=404)
    return ok(reputation=build_reputation(shop))
