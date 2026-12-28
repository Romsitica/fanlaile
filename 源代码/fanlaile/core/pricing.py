"""计价服务：菜品校验、优惠计算（互斥取最大）、配送费规则、距离计算。

所有金额一律以「分」为单位的整数，全部由服务端重算，绝不信任前端传入的金额。
"""
from datetime import datetime, time as dtime
from math import asin, ceil, cos, radians, sin, sqrt

from .auth import ApiError
from .models import Dish, PlatformConfig, Promotion


def resolve_items(restaurant, items, lock=False):
    """校验下单菜品并返回 [(dish, quantity, subtotal_cents)]；合并同菜品数量。"""
    if not isinstance(items, list) or not items:
        raise ApiError("请选择要点的菜品")
    if len(items) > 50:
        raise ApiError("单笔订单菜品数量过多")
    merged = {}
    for item in items:
        if not isinstance(item, dict):
            raise ApiError("菜品参数格式有误")
        try:
            dish_id = int(item.get("dishId"))
            quantity = int(item.get("quantity"))
        except (TypeError, ValueError):
            raise ApiError("菜品参数格式有误")
        if quantity <= 0 or quantity > 99:
            raise ApiError("单个菜品数量需在 1-99 之间")
        merged[dish_id] = merged.get(dish_id, 0) + quantity

    qs = Dish.objects.filter(restaurant=restaurant, id__in=list(merged.keys()))
    if lock:
        qs = qs.select_for_update()
    dishes = {dish.id: dish for dish in qs}
    lines = []
    for dish_id, quantity in merged.items():
        dish = dishes.get(dish_id)
        if dish is None:
            raise ApiError("包含不存在或不属于该店的菜品")
        if dish.status != Dish.STATUS_ON:
            raise ApiError(f"「{dish.name}」已下架，请刷新菜单")
        if dish.sold_out:
            raise ApiError(f"「{dish.name}」已售罄")
        if dish.stock < quantity:
            raise ApiError(f"「{dish.name}」库存不足，仅剩 {dish.stock} 份")
        if dish.price_cents <= 0:
            raise ApiError(f"「{dish.name}」价格异常，请联系商家")
        lines.append((dish, quantity, dish.price_cents * quantity))
    return lines


def promo_discount_for(promo, subtotal_cents):
    """单个活动对当前小计的优惠金额（分）。"""
    if promo.status != Promotion.STATUS_ON or subtotal_cents <= 0:
        return 0
    if promo.promo_type == Promotion.TYPE_FULL_REDUCE:
        if subtotal_cents >= promo.threshold_cents > 0:
            return min(promo.reduce_cents, subtotal_cents)
        return 0
    if promo.promo_type == Promotion.TYPE_DISCOUNT:
        if promo.threshold_cents and subtotal_cents < promo.threshold_cents:
            return 0
        if not promo.discount or promo.discount <= 0 or promo.discount >= 10:
            return 0
        return int(round(subtotal_cents * (10 - promo.discount) / 10))
    if promo.promo_type == Promotion.TYPE_NEW_CUSTOMER:
        return min(promo.reduce_cents, subtotal_cents)
    return 0


def best_promotion(restaurant, subtotal_cents, is_new_customer=False):
    """在店铺进行中的活动里选优惠金额最大的一项（互斥），返回 (promo, discount_cents) 或 None。"""
    best = None
    for promo in restaurant.promotions.filter(status=Promotion.STATUS_ON):
        if promo.promo_type == Promotion.TYPE_NEW_CUSTOMER and not is_new_customer:
            continue
        discount = promo_discount_for(promo, subtotal_cents)
        if discount <= 0:
            continue
        if best is None or discount > best[1]:
            best = (promo, discount)
    return best


def is_peak_time(now=None):
    """高峰时段：11:30-13:30 与 17:30-19:30。"""
    current = (now or datetime.now()).time()
    return dtime(11, 30) <= current <= dtime(13, 30) or dtime(17, 30) <= current <= dtime(19, 30)


def distance_km(lat1, lng1, lat2, lng2):
    """两点直线距离（公里，Haversine）。"""
    radius = 6371.0
    d_lat = radians(lat2 - lat1)
    d_lng = radians(lng2 - lng1)
    a = sin(d_lat / 2) ** 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(d_lng / 2) ** 2
    return 2 * radius * asin(min(1.0, sqrt(a)))


def calc_delivery_fee(config, subtotal_cents, distance=None, now=None):
    """按平台规则计算配送费，返回 (fee_cents, detail_text, waived)。"""
    fee = config.delivery_base_fee_cents
    detail = f"起步配送费 ¥{fee / 100:.2f}（{config.delivery_base_km:g} 公里内）"
    if distance is not None and distance > config.delivery_base_km:
        extra_km = ceil(distance - config.delivery_base_km)
        extra_fee = extra_km * config.delivery_per_km_cents
        fee += extra_fee
        detail += f" + 超出 {extra_km} 公里加价 ¥{extra_fee / 100:.2f}"
    if is_peak_time(now) and config.delivery_peak_fee_cents:
        fee += config.delivery_peak_fee_cents
        detail += f" + 高峰时段加价 ¥{config.delivery_peak_fee_cents / 100:.2f}"
    waived = False
    if config.delivery_free_threshold_cents and subtotal_cents >= config.delivery_free_threshold_cents:
        fee = 0
        waived = True
        detail = f"已满 ¥{config.delivery_free_threshold_cents / 100:.0f}，免配送费"
    return fee, detail, waived


def build_quote(restaurant, lines, is_new_customer, lat=None, lng=None, now=None):
    """组装报价：小计、优惠、配送费、实付合计与明细。"""
    subtotal = sum(sub for _, _, sub in lines)
    best = best_promotion(restaurant, subtotal, is_new_customer)
    discount = best[1] if best else 0
    promo_title = best[0].title if best else ""
    distance = None
    if lat is not None and lng is not None and restaurant.lat is not None and restaurant.lng is not None:
        distance = round(distance_km(lat, lng, restaurant.lat, restaurant.lng), 2)
    config = PlatformConfig.load()
    fee, detail, waived = calc_delivery_fee(config, subtotal, distance, now)
    total = subtotal - discount + fee
    return {
        "restaurantId": restaurant.id,
        "restaurantName": restaurant.name,
        "subtotalCents": subtotal,
        "deliveryFeeCents": fee,
        "deliveryDetail": detail,
        "deliveryWaived": waived,
        "distanceKm": distance,
        "discountCents": discount,
        "promotionTitle": promo_title,
        "totalCents": total,
        "newCustomer": bool(is_new_customer),
        "items": [
            {
                "dishId": dish.id,
                "dishName": dish.name,
                "imageUrl": dish.image_url,
                "unitPriceCents": dish.price_cents,
                "quantity": quantity,
                "subtotalCents": subtotal_cents,
            }
            for dish, quantity, subtotal_cents in lines
        ],
    }
