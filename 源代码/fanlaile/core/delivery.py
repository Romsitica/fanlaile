"""骑手配送：管理员指派骑手、骑手取餐/送达/位置上报与在线状态。"""
from datetime import datetime

from django.db import transaction

from .ai_delivery import enrich_rider_orders, finalize_prediction, record_prediction
from .auth import ApiError, api, body, need_str, ok
from .models import Order, OrderEvent, Rider, RiderLocation


def _actor(user):
    return user.real_name or user.nickname or user.phone


def _rider_of(request, require_approved=True):
    rider = Rider.objects.select_related("user").filter(user=request.user_obj).first()
    if rider is None:
        raise ApiError("尚未提交骑手申请", status=404)
    if require_approved and rider.status != Rider.STATUS_APPROVED:
        raise ApiError("骑手账号尚未通过审核，暂不能配送", status=403)
    return rider


@api(methods=("POST",), auth=True, roles=("admin",))
def admin_assign_rider(request, order_id):
    """管理员为「待取餐」订单指派骑手（可改派）。"""
    data = body(request)
    try:
        rider_id = int(data.get("riderId"))
    except (TypeError, ValueError):
        raise ApiError("请选择骑手")
    with transaction.atomic():
        order = (
            Order.objects.select_for_update()
            .select_related("rider", "rider__user")
            .filter(id=order_id)
            .first()
        )
        if order is None:
            raise ApiError("订单不存在", status=404)
        if order.status != Order.STATUS_READY:
            raise ApiError("只有「待取餐」的订单可以指派骑手")
        rider = Rider.objects.select_related("user").filter(id=rider_id).first()
        if rider is None:
            raise ApiError("骑手不存在", status=404)
        if rider.status != Rider.STATUS_APPROVED:
            raise ApiError("该骑手尚未通过审核，不能指派")
        prev_rider = order.rider
        order.rider = rider
        order.assigned_at = datetime.now()
        order.save(update_fields=["rider", "assigned_at", "updated_at"])
        note = f"指派骑手：{rider.real_name}（{rider.user.phone}）"
        if prev_rider:
            note += f"，原骑手：{prev_rider.real_name}"
        OrderEvent.objects.create(
            order=order,
            action="指派骑手",
            from_status=order.status,
            to_status=order.status,
            actor_role=request.user_obj.role,
            actor_name=_actor(request.user_obj),
            note=note[:255],
        )
        record_prediction(order, order.assigned_at)
    return ok(order=order.to_dict())


@api(methods=("POST",), auth=True, roles=("rider",))
def rider_availability(request):
    rider = _rider_of(request)
    online = body(request).get("online")
    if not isinstance(online, bool):
        raise ApiError("参数 online 需为布尔值")
    rider.online = online
    rider.save(update_fields=["online", "updated_at"])
    return ok(rider=rider.to_dict())


@api(methods=("GET",), auth=True, roles=("rider",))
def rider_orders(request):
    """骑手的配送单：tab=ready（待取餐）/delivering（配送中）/done（已完成）/active（进行中，默认）。"""
    rider = _rider_of(request)
    tab = request.GET.get("tab", "active")
    qs = (
        Order.objects.select_related("restaurant", "user", "rider", "rider__user")
        .prefetch_related("items")
        .filter(rider=rider)
        .order_by("-created_at")
    )
    if tab == "ready":
        qs = qs.filter(status=Order.STATUS_READY)
    elif tab == "delivering":
        qs = qs.filter(status=Order.STATUS_DELIVERING)
    elif tab == "done":
        qs = qs.filter(status__in=[Order.STATUS_DELIVERED, Order.STATUS_SETTLED, Order.STATUS_REVIEWED])
    else:
        qs = qs.filter(status__in=[Order.STATUS_READY, Order.STATUS_DELIVERING])
    orders = list(qs[:100])
    return ok(orders=enrich_rider_orders(rider, orders))


@api(methods=("POST",), auth=True, roles=("rider",))
def rider_pickup(request, order_id):
    """骑手到店取餐：待取餐 → 配送中。"""
    rider = _rider_of(request)
    with transaction.atomic():
        order = Order.objects.select_for_update().filter(id=order_id, rider=rider).first()
        if order is None:
            raise ApiError("订单不存在或未指派给你", status=404)
        if order.status != Order.STATUS_READY:
            raise ApiError("当前订单状态不是「待取餐」")
        prev = order.status
        order.status = Order.STATUS_DELIVERING
        order.save(update_fields=["status", "updated_at"])
        OrderEvent.objects.create(
            order=order,
            action="骑手已取餐，开始配送",
            from_status=prev,
            to_status=Order.STATUS_DELIVERING,
            actor_role="rider",
            actor_name=rider.real_name,
            note="",
        )
        order.rider = rider
        record_prediction(order, datetime.now())
    return ok(order=order.to_dict())


@api(methods=("POST",), auth=True, roles=("rider",))
def rider_delivered(request, order_id):
    """骑手送达：配送中 → 已送达。"""
    rider = _rider_of(request)
    note = need_str(body(request), "note", max_length=255, required=False)
    with transaction.atomic():
        order = Order.objects.select_for_update().filter(id=order_id, rider=rider).first()
        if order is None:
            raise ApiError("订单不存在或未指派给你", status=404)
        if order.status != Order.STATUS_DELIVERING:
            raise ApiError("当前订单状态不是「配送中」")
        prev = order.status
        order.status = Order.STATUS_DELIVERED
        order.delivered_at = datetime.now()
        order.save(update_fields=["status", "delivered_at", "updated_at"])
        OrderEvent.objects.create(
            order=order,
            action="骑手已送达",
            from_status=prev,
            to_status=Order.STATUS_DELIVERED,
            actor_role="rider",
            actor_name=rider.real_name,
            note=note[:255],
        )
        order.rider = rider
        finalize_prediction(order, order.delivered_at)
    return ok(order=order.to_dict())


@api(methods=("POST",), auth=True, roles=("rider",))
def rider_location(request):
    """上报位置：更新骑手最近坐标；配送中的订单额外记录轨迹点。"""
    rider = _rider_of(request)
    data = body(request)
    try:
        lat = float(data.get("lat"))
        lng = float(data.get("lng"))
    except (TypeError, ValueError):
        raise ApiError("坐标格式不正确")
    if not (-90 <= lat <= 90 and -180 <= lng <= 180):
        raise ApiError("坐标超出范围")
    rider.lat = lat
    rider.lng = lng
    rider.last_location_at = datetime.now()
    rider.save(update_fields=["lat", "lng", "last_location_at", "updated_at"])
    order_id = data.get("orderId")
    if order_id:
        try:
            order_id = int(order_id)
        except (TypeError, ValueError):
            order_id = None
    if order_id:
        order = Order.objects.filter(
            id=order_id, rider=rider, status__in=[Order.STATUS_READY, Order.STATUS_DELIVERING]
        ).first()
    else:
        order = (
            Order.objects.filter(rider=rider, status=Order.STATUS_DELIVERING)
            .order_by("assigned_at", "id")
            .first()
        )
    if order:
        RiderLocation.objects.create(rider=rider, order=order, lat=lat, lng=lng)
    return ok(lat=lat, lng=lng, orderId=order.id if order else None)
