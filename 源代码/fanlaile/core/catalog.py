"""菜品/分类/优惠活动（商家管理）与食客浏览店铺/菜单的公开接口。"""
from django.db import transaction
from django.db.models import Count, Q

from .auth import ApiError, api, body, need_str, ok, to_int
from .models import Dish, DishCategory, Promotion, Restaurant


def _shop_of(request, require_approved=True):
    shop = Restaurant.objects.filter(owner=request.user_obj).first()
    if shop is None:
        raise ApiError("请先提交饭店入驻申请", status=404)
    if require_approved and shop.status != Restaurant.STATUS_APPROVED:
        raise ApiError("饭店尚未通过认证，暂不能进行该操作", status=403)
    return shop


# ---------------------------------------------------------------- 分类
@api(methods=("GET", "POST"), auth=True, roles=("merchant",))
def categories(request):
    if request.method == "POST":
        shop = _shop_of(request)
        data = body(request)
        name = need_str(data, "name", max_length=32)
        sort_order = to_int(data.get("sortOrder"), "sortOrder", default=0, minimum=-999, maximum=999)
        if DishCategory.objects.filter(restaurant=shop, name=name).exists():
            raise ApiError("已存在同名分类")
        category = DishCategory.objects.create(restaurant=shop, name=name, sort_order=sort_order)
        return ok(category=category.to_dict())
    shop = _shop_of(request, require_approved=False)
    qs = DishCategory.objects.filter(restaurant=shop)
    return ok(categories=[c.to_dict() for c in qs])


@api(methods=("PUT", "POST"), auth=True, roles=("merchant",))
def category_update(request, category_id):
    shop = _shop_of(request)
    category = DishCategory.objects.filter(id=category_id, restaurant=shop).first()
    if category is None:
        raise ApiError("分类不存在", status=404)
    data = body(request)
    fields = []
    if "name" in data:
        name = need_str(data, "name", max_length=32)
        if DishCategory.objects.filter(restaurant=shop, name=name).exclude(id=category.id).exists():
            raise ApiError("已存在同名分类")
        category.name = name
        fields.append("name")
    if "sortOrder" in data:
        category.sort_order = to_int(data.get("sortOrder"), "sortOrder", minimum=-999, maximum=999)
        fields.append("sort_order")
    if fields:
        category.save(update_fields=fields)
    return ok(category=category.to_dict())


@api(methods=("POST", "DELETE"), auth=True, roles=("merchant",))
def category_delete(request, category_id):
    shop = _shop_of(request)
    category = DishCategory.objects.filter(id=category_id, restaurant=shop).first()
    if category is None:
        raise ApiError("分类不存在", status=404)
    with transaction.atomic():
        Dish.objects.filter(category=category).update(category=None)
        category.delete()
    return ok()


# ---------------------------------------------------------------- 菜品
def _apply_dish_fields(dish, data, shop, creating=False):
    fields = []
    if creating or "name" in data:
        dish.name = need_str(data, "name", max_length=64)
        fields.append("name")
    if creating or "categoryId" in data:
        raw = data.get("categoryId")
        if raw in (None, "", 0, "0"):
            dish.category = None
        else:
            cid = to_int(raw, "categoryId", minimum=1)
            category = DishCategory.objects.filter(id=cid, restaurant=shop).first()
            if category is None:
                raise ApiError("分类不存在")
            dish.category = category
        fields.append("category")
    if creating or "description" in data:
        dish.description = need_str(data, "description", max_length=255, required=False)
        fields.append("description")
    if creating or "priceCents" in data:
        dish.price_cents = to_int(data.get("priceCents"), "priceCents", minimum=1, maximum=1000000)
        fields.append("price_cents")
    if creating or "originPriceCents" in data:
        raw = data.get("originPriceCents")
        if raw in (None, "", 0, "0"):
            dish.origin_price_cents = None
        else:
            price = to_int(raw, "originPriceCents", minimum=0, maximum=1000000)
            if price and dish.price_cents and price < dish.price_cents:
                raise ApiError("划线价不能低于售价")
            dish.origin_price_cents = price
        fields.append("origin_price_cents")
    if creating or "imageUrl" in data:
        dish.image_url = need_str(data, "imageUrl", max_length=512, required=False)
        fields.append("image_url")
    if creating or "stock" in data:
        dish.stock = to_int(data.get("stock"), "stock", default=99, minimum=0, maximum=99999)
        fields.append("stock")
    if "soldOut" in data:
        dish.sold_out = bool(data.get("soldOut"))
        fields.append("sold_out")
    if creating:
        status = str(data.get("status") or Dish.STATUS_ON)
        if status not in Dish.STATUS_TEXT:
            raise ApiError("菜品状态不正确")
        dish.status = status
        fields.append("status")
    elif "status" in data:
        status = str(data.get("status") or "")
        if status not in Dish.STATUS_TEXT:
            raise ApiError("菜品状态不正确")
        dish.status = status
        fields.append("status")
    return fields


@api(methods=("GET", "POST"), auth=True, roles=("merchant",))
def dishes(request):
    if request.method == "POST":
        shop = _shop_of(request)
        data = body(request)
        dish = Dish(restaurant=shop)
        _apply_dish_fields(dish, data, shop, creating=True)
        dish.save()
        return ok(dish=dish.to_dict())
    shop = _shop_of(request, require_approved=False)
    qs = Dish.objects.filter(restaurant=shop).select_related("category")
    category = request.GET.get("category", "")
    status = request.GET.get("status", "")
    keyword = request.GET.get("keyword", "").strip()
    if category == "none":
        qs = qs.filter(category__isnull=True)
    elif category:
        qs = qs.filter(category_id=to_int(category, "category", minimum=1))
    if status in Dish.STATUS_TEXT:
        qs = qs.filter(status=status)
    if keyword:
        qs = qs.filter(Q(name__icontains=keyword) | Q(description__icontains=keyword))
    return ok(dishes=[d.to_dict() for d in qs[:300]])


@api(methods=("PUT", "POST"), auth=True, roles=("merchant",))
def dish_update(request, dish_id):
    shop = _shop_of(request)
    dish = Dish.objects.select_related("category").filter(id=dish_id, restaurant=shop).first()
    if dish is None:
        raise ApiError("菜品不存在", status=404)
    fields = _apply_dish_fields(dish, body(request), shop)
    if fields:
        dish.save(update_fields=fields + ["updated_at"])
    return ok(dish=dish.to_dict())


@api(methods=("POST",), auth=True, roles=("merchant",))
def dish_status(request, dish_id):
    shop = _shop_of(request)
    dish = Dish.objects.filter(id=dish_id, restaurant=shop).first()
    if dish is None:
        raise ApiError("菜品不存在", status=404)
    data = body(request)
    status = need_str(data, "status", max_length=8)
    if status not in Dish.STATUS_TEXT:
        raise ApiError("菜品状态不正确")
    dish.status = status
    dish.save(update_fields=["status", "updated_at"])
    return ok(dish=dish.to_dict())


@api(methods=("POST",), auth=True, roles=("merchant",))
def dish_stock(request, dish_id):
    shop = _shop_of(request)
    dish = Dish.objects.filter(id=dish_id, restaurant=shop).first()
    if dish is None:
        raise ApiError("菜品不存在", status=404)
    data = body(request)
    fields = []
    if "stock" in data:
        dish.stock = to_int(data.get("stock"), "stock", minimum=0, maximum=99999)
        fields.append("stock")
    if "soldOut" in data:
        dish.sold_out = bool(data.get("soldOut"))
        fields.append("sold_out")
    if not fields:
        raise ApiError("缺少需要修改的字段")
    dish.save(update_fields=fields + ["updated_at"])
    return ok(dish=dish.to_dict())


@api(methods=("POST", "DELETE"), auth=True, roles=("merchant",))
def dish_delete(request, dish_id):
    shop = _shop_of(request)
    dish = Dish.objects.filter(id=dish_id, restaurant=shop).first()
    if dish is None:
        raise ApiError("菜品不存在", status=404)
    dish.delete()
    return ok()


# ---------------------------------------------------------------- 优惠活动
def _apply_promotion_fields(promo, data, shop, creating=False):
    fields = []
    if creating or "title" in data:
        promo.title = need_str(data, "title", max_length=64)
        fields.append("title")
    if creating or "promoType" in data:
        promo_type = need_str(data, "promoType", max_length=16)
        if promo_type not in Promotion.TYPE_TEXT:
            raise ApiError("优惠类型不正确")
        promo.promo_type = promo_type
        fields.append("promo_type")
    if creating or "thresholdCents" in data:
        promo.threshold_cents = to_int(
            data.get("thresholdCents"), "thresholdCents", default=0, minimum=0, maximum=1000000
        )
        fields.append("threshold_cents")
    if creating or "reduceCents" in data:
        promo.reduce_cents = to_int(
            data.get("reduceCents"), "reduceCents", default=0, minimum=0, maximum=1000000
        )
        fields.append("reduce_cents")
    if creating or "discount" in data:
        raw = data.get("discount")
        if raw in (None, ""):
            promo.discount = None
        else:
            if isinstance(raw, bool):
                raise ApiError("折扣需为数字")
            try:
                promo.discount = round(float(raw), 2)
            except (TypeError, ValueError):
                raise ApiError("折扣需为数字")
        fields.append("discount")
    if creating:
        status = str(data.get("status") or Promotion.STATUS_ON)
        if status not in Promotion.STATUS_TEXT:
            raise ApiError("活动状态不正确")
        promo.status = status
        fields.append("status")
    elif "status" in data:
        status = str(data.get("status") or "")
        if status not in Promotion.STATUS_TEXT:
            raise ApiError("活动状态不正确")
        promo.status = status
        fields.append("status")

    if promo.promo_type == Promotion.TYPE_FULL_REDUCE:
        if promo.threshold_cents <= 0:
            raise ApiError("满减活动需设置门槛金额")
        if promo.reduce_cents <= 0 or promo.reduce_cents >= promo.threshold_cents:
            raise ApiError("立减金额需大于 0 且小于门槛金额")
        if promo.discount is not None:
            promo.discount = None
            if "discount" not in fields:
                fields.append("discount")
    elif promo.promo_type == Promotion.TYPE_DISCOUNT:
        if promo.discount is None or promo.discount <= 0 or promo.discount >= 10:
            raise ApiError("折扣需在 0-10 之间（如 8.5 表示 8.5 折）")
        if promo.reduce_cents:
            promo.reduce_cents = 0
            if "reduce_cents" not in fields:
                fields.append("reduce_cents")
    else:  # 新客立减
        if promo.reduce_cents <= 0:
            raise ApiError("新客立减金额需大于 0")
        if promo.threshold_cents:
            raise ApiError("新客立减不需要门槛金额")
        if promo.discount is not None:
            promo.discount = None
            if "discount" not in fields:
                fields.append("discount")

    if promo.status == Promotion.STATUS_ON:
        qs = Promotion.objects.filter(
            restaurant=shop, promo_type=promo.promo_type, status=Promotion.STATUS_ON
        )
        if promo.pk:
            qs = qs.exclude(pk=promo.pk)
        if qs.exists():
            raise ApiError("同一类型已有进行中的活动，请先停用原活动")
    return fields


@api(methods=("GET", "POST"), auth=True, roles=("merchant",))
def promotions(request):
    if request.method == "POST":
        shop = _shop_of(request)
        promo = Promotion(restaurant=shop)
        fields = _apply_promotion_fields(promo, body(request), shop, creating=True)
        promo.save()
        return ok(promotion=promo.to_dict())
    shop = _shop_of(request, require_approved=False)
    return ok(promotions=[p.to_dict() for p in Promotion.objects.filter(restaurant=shop)])


@api(methods=("PUT", "POST"), auth=True, roles=("merchant",))
def promotion_update(request, promotion_id):
    shop = _shop_of(request)
    promo = Promotion.objects.filter(id=promotion_id, restaurant=shop).first()
    if promo is None:
        raise ApiError("活动不存在", status=404)
    fields = _apply_promotion_fields(promo, body(request), shop)
    if fields:
        promo.save(update_fields=fields)
    return ok(promotion=promo.to_dict())


@api(methods=("POST",), auth=True, roles=("merchant",))
def promotion_status(request, promotion_id):
    shop = _shop_of(request)
    promo = Promotion.objects.filter(id=promotion_id, restaurant=shop).first()
    if promo is None:
        raise ApiError("活动不存在", status=404)
    status = need_str(body(request), "status", max_length=8)
    if status not in Promotion.STATUS_TEXT:
        raise ApiError("活动状态不正确")
    if status == Promotion.STATUS_ON:
        exists = Promotion.objects.filter(
            restaurant=shop, promo_type=promo.promo_type, status=Promotion.STATUS_ON
        ).exclude(pk=promo.pk).exists()
        if exists:
            raise ApiError("同一类型已有进行中的活动，请先停用原活动")
    promo.status = status
    promo.save(update_fields=["status"])
    return ok(promotion=promo.to_dict())


@api(methods=("POST", "DELETE"), auth=True, roles=("merchant",))
def promotion_delete(request, promotion_id):
    shop = _shop_of(request)
    promo = Promotion.objects.filter(id=promotion_id, restaurant=shop).first()
    if promo is None:
        raise ApiError("活动不存在", status=404)
    promo.delete()
    return ok()


# ---------------------------------------------------------------- 食客浏览（公开）
@api(methods=("GET",))
def shop_list(request):
    qs = Restaurant.objects.filter(status=Restaurant.STATUS_APPROVED).order_by("-rating_avg", "-created_at")
    category = request.GET.get("category", "").strip()
    keyword = request.GET.get("keyword", "").strip()
    if category:
        qs = qs.filter(category=category)
    if keyword:
        qs = qs.filter(
            Q(name__icontains=keyword) | Q(description__icontains=keyword) | Q(category__icontains=keyword)
        )
    # 分类去重：清除默认排序后再分组计数，避免 ordering 字段进入 DISTINCT 导致「中式快餐」等重复出现
    cat_rows = (
        Restaurant.objects.filter(status=Restaurant.STATUS_APPROVED)
        .exclude(category="")
        .order_by()
        .values("category")
        .annotate(shop_count=Count("id"))
        .order_by("-shop_count", "category")
    )
    all_cats = list(dict.fromkeys(row["category"] for row in cat_rows))
    from .ai_recommend import rank_shops
    return ok(shops=rank_shops(request, qs), categories=all_cats)


@api(methods=("GET",))
def shop_detail(request, shop_id):
    shop = Restaurant.objects.filter(id=shop_id, status=Restaurant.STATUS_APPROVED).first()
    if shop is None:
        raise ApiError("店铺不存在或暂未营业", status=404)
    categories = list(shop.categories.all())
    grouped = {}
    for dish in shop.dishes.filter(status=Dish.STATUS_ON).select_related("category").order_by("id"):
        grouped.setdefault(dish.category_id, []).append(dish.to_dict())
    payload = [
        {"id": c.id, "name": c.name, "dishes": grouped.get(c.id, [])} for c in categories
    ]
    uncategorized = grouped.get(None, [])
    if uncategorized:
        payload.append({"id": 0, "name": "其他", "dishes": uncategorized})
    promo_list = [p.to_dict() for p in shop.promotions.filter(status=Promotion.STATUS_ON)]
    return ok(shop=shop.to_dict(), categories=payload, promotions=promo_list)
