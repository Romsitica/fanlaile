"""订单与收款：报价、下单、支付凭证、取消、管理员确认到账。"""
import secrets
from datetime import datetime, timedelta

from django.db import transaction
from django.db.models import Q

from .accounts import PHONE_RE
from .ai_delivery import estimate_eta, finalize_prediction
from .auth import ApiError, api, body, need_str, ok, to_int
from .models import (
    Dish,
    Order,
    OrderEvent,
    OrderIssue,
    OrderItem,
    PlatformConfig,
    Refund,
    Restaurant,
    Review,
    User,
)
from .pricing import build_quote, resolve_items

PAY_TIMEOUT_MINUTES = 15


def _opt_float(value):
    if value in (None, ""):
        return None
    if isinstance(value, bool):
        raise ApiError("坐标格式不正确")
    try:
        return float(value)
    except (TypeError, ValueError):
        raise ApiError("坐标格式不正确")


def _approved_shop(raw):
    shop_id = to_int(raw, "restaurantId", minimum=1)
    shop = Restaurant.objects.filter(id=shop_id, status=Restaurant.STATUS_APPROVED).first()
    if shop is None:
        raise ApiError("店铺不存在或暂未营业", status=404)
    return shop


def _new_order_no():
    while True:
        order_no = "FL" + datetime.now().strftime("%y%m%d%H%M%S") + f"{secrets.randbelow(10000):04d}"
        if not Order.objects.filter(order_no=order_no).exists():
            return order_no


def is_new_customer(user, restaurant):
    """新客 = 该用户在该店没有非取消的订单。"""
    return not Order.objects.filter(user=user, restaurant=restaurant).exclude(
        status=Order.STATUS_CANCELLED
    ).exists()


def _restore_order_stock(order):
    """归还订单预扣的库存（需在事务内调用）。"""
    for item in order.items.all():
        if item.dish_id:
            dish = Dish.objects.select_for_update().filter(id=item.dish_id).first()
            if dish:
                dish.stock += item.quantity
                dish.save(update_fields=["stock", "updated_at"])


def _release_stale_orders():
    """超时未支付的在线订单自动取消并归还库存（惰性触发）。"""
    deadline = datetime.now() - timedelta(minutes=PAY_TIMEOUT_MINUTES)
    with transaction.atomic():
        stale = list(
            Order.objects.select_for_update().filter(
                status=Order.STATUS_CREATED,
                pay_status=Order.PAY_UNPAID,
                created_at__lt=deadline,
            )
        )
        for order in stale:
            _restore_order_stock(order)
            order.status = Order.STATUS_CANCELLED
            order.reject_reason = "超时未支付，系统自动取消"
            order.save(update_fields=["status", "reject_reason", "updated_at"])
        if stale:
            print(f"[ORDER] 超时未支付自动取消 {len(stale)} 笔", flush=True)


# ---------------------------------------------------------------- 报价
@api(methods=("POST",), auth=True, roles=("customer",))
def quote(request):
    data = body(request)
    shop = _approved_shop(data.get("restaurantId"))
    lines = resolve_items(shop, data.get("items"))
    new_customer = is_new_customer(request.user_obj, shop)
    lat = _opt_float(data.get("lat"))
    lng = _opt_float(data.get("lng"))
    quote_data = build_quote(shop, lines, new_customer, lat, lng)
    dest = (lat, lng) if (lat is not None and lng is not None) else None
    quote_data["eta"] = estimate_eta(shop, distance=quote_data["distanceKm"], dest=dest)
    return ok(quote=quote_data)


# ---------------------------------------------------------------- 下单
def _create_order(request):
    data = body(request)
    pay_method = need_str(data, "payMethod", max_length=16, required=False, default=Order.PAY_WECHAT_QR)
    if pay_method not in Order.PAY_TEXT:
        raise ApiError("支付方式不正确")
    contact_name = need_str(data, "contactName", max_length=32)
    contact_phone = need_str(data, "contactPhone", max_length=20)
    if not PHONE_RE.match(contact_phone):
        raise ApiError("收货手机号格式不正确")
    address_text = need_str(data, "addressText", max_length=200)
    note = need_str(data, "note", max_length=128, required=False)
    lat = _opt_float(data.get("lat"))
    lng = _opt_float(data.get("lng"))

    with transaction.atomic():
        _release_stale_orders()
        shop = _approved_shop(data.get("restaurantId"))
        shop = Restaurant.objects.select_for_update().get(id=shop.id)
        lines = resolve_items(shop, data.get("items"), lock=True)
        user = request.user_obj
        new_customer = is_new_customer(user, shop)
        quote_data = build_quote(shop, lines, new_customer, lat, lng)

        # 预扣库存；取消或超时归还
        for dish, quantity, _ in lines:
            dish.stock -= quantity
            dish.save(update_fields=["stock", "updated_at"])

        # 货到付款：直接进入「已支付/可接单」；在线支付：待支付，等待收款确认
        status = Order.STATUS_PAID if pay_method == Order.PAY_CASH else Order.STATUS_CREATED
        order = Order.objects.create(
            order_no=_new_order_no(),
            user=user,
            restaurant=shop,
            status=status,
            pay_method=pay_method,
            pay_status=Order.PAY_UNPAID,
            subtotal_cents=quote_data["subtotalCents"],
            delivery_fee_cents=quote_data["deliveryFeeCents"],
            discount_cents=quote_data["discountCents"],
            total_cents=quote_data["totalCents"],
            promotion_title=quote_data["promotionTitle"],
            delivery_detail=quote_data["deliveryDetail"],
            distance_km=quote_data["distanceKm"],
            contact_name=contact_name,
            contact_phone=contact_phone,
            address_text=address_text,
            lat=lat,
            lng=lng,
            note=note,
        )
        for dish, quantity, subtotal_cents in lines:
            OrderItem.objects.create(
                order=order,
                dish=dish,
                dish_name=dish.name,
                image_url=dish.image_url,
                unit_price_cents=dish.price_cents,
                quantity=quantity,
                subtotal_cents=subtotal_cents,
            )
        OrderEvent.objects.create(
            order=order,
            action="创建订单",
            from_status="",
            to_status=status,
            actor_role=user.role,
            actor_name=_actor_name(user),
            note=f"支付方式：{Order.PAY_TEXT.get(pay_method, pay_method)}",
        )
    return ok(order=order.to_dict())


# ---------------------------------------------------------------- 查询
def _query_orders(user, params):
    qs = (
        Order.objects.select_related("restaurant", "user", "rider", "rider__user")
        .prefetch_related("items")
        .order_by("-created_at")
    )
    if user.role == User.ROLE_CUSTOMER:
        qs = qs.filter(user=user)
    elif user.role == User.ROLE_MERCHANT:
        shop = Restaurant.objects.filter(owner=user).first()
        if shop is None:
            raise ApiError("请先提交饭店入驻申请", status=404)
        qs = qs.filter(restaurant=shop)
    elif user.role != User.ROLE_ADMIN:
        raise ApiError("暂无权查看订单", status=403)
    status = params.get("status", "")
    if status in Order.STATUS_TEXT:
        qs = qs.filter(status=status)
    pay_status = params.get("payStatus", "")
    if pay_status in Order.PAY_STATUS_TEXT:
        qs = qs.filter(pay_status=pay_status)
    keyword = str(params.get("keyword", "") or "").strip()
    if keyword:
        qs = qs.filter(
            Q(order_no__icontains=keyword)
            | Q(contact_phone__icontains=keyword)
            | Q(contact_name__icontains=keyword)
        )
    return qs


@api(methods=("GET", "POST"), auth=True)
def orders(request):
    if request.method == "POST":
        if request.user_obj.role != User.ROLE_CUSTOMER:
            raise ApiError("仅食客账号可以下单", status=403)
        return _create_order(request)
    _release_stale_orders()
    qs = _query_orders(request.user_obj, request.GET)
    return ok(orders=[order.to_dict() for order in qs[:100]])


@api(methods=("GET",), auth=True, roles=("admin",))
def admin_orders(request):
    _release_stale_orders()
    qs = _query_orders(request.user_obj, request.GET)
    return ok(orders=[order.to_dict() for order in qs[:200]])


@api(methods=("GET",), auth=True)
def order_detail(request, order_id):
    order = (
        Order.objects.select_related("restaurant", "user", "rider", "rider__user")
        .prefetch_related("items", "events", "refunds", "issues")
        .filter(id=order_id)
        .first()
    )
    if order is None:
        raise ApiError("订单不存在", status=404)
    user = request.user_obj
    allowed = user.role == User.ROLE_ADMIN or (
        user.role == User.ROLE_CUSTOMER and order.user_id == user.id
    )
    if not allowed and user.role == User.ROLE_MERCHANT:
        allowed = order.restaurant.owner_id == user.id
    if not allowed and user.role == User.ROLE_RIDER and order.rider_id:
        allowed = order.rider.user_id == user.id
    if not allowed:
        raise ApiError("无权查看该订单", status=403)
    payload = order.to_dict()
    payload["events"] = [event.to_dict() for event in order.events.all()]
    payload["refunds"] = [refund.to_dict() for refund in order.refunds.all()]
    payload["issues"] = [issue.to_dict() for issue in order.issues.all()]
    review = (
        Review.objects.select_related("restaurant", "user", "rider")
        .filter(order=order)
        .first()
    )
    payload["review"] = review.to_dict() if review else None
    # 支付页收款码：优先本店收款码，未设置时回退平台收款码
    config = PlatformConfig.load()
    shop = order.restaurant
    payload["payQr"] = {
        "wechatQr": shop.pay_wechat_qr or config.pay_wechat_qr,
        "alipayQr": shop.pay_alipay_qr or config.pay_alipay_qr,
        "wechatSource": "merchant" if shop.pay_wechat_qr else ("platform" if config.pay_wechat_qr else ""),
        "alipaySource": "merchant" if shop.pay_alipay_qr else ("platform" if config.pay_alipay_qr else ""),
    }
    return ok(order=payload)


# ---------------------------------------------------------------- 取消 / 支付凭证
@api(methods=("POST",), auth=True, roles=("customer",))
def cancel(request, order_id):
    with transaction.atomic():
        order = Order.objects.select_for_update().filter(id=order_id, user=request.user_obj).first()
        if order is None:
            raise ApiError("订单不存在", status=404)
        if order.status != Order.STATUS_CREATED:
            raise ApiError("当前订单状态不能取消")
        if order.pay_status != Order.PAY_UNPAID:
            raise ApiError("订单已支付，不能自助取消；如需退款请申请退款")
        _restore_order_stock(order)
        order.status = Order.STATUS_CANCELLED
        order.reject_reason = "用户取消"
        order.save(update_fields=["status", "reject_reason", "updated_at"])
        OrderEvent.objects.create(
            order=order,
            action="用户取消订单",
            from_status=Order.STATUS_CREATED,
            to_status=Order.STATUS_CANCELLED,
            actor_role=request.user_obj.role,
            actor_name=_actor_name(request.user_obj),
            note="未支付前自助取消",
        )
    return ok(order=order.to_dict())


@api(methods=("POST",), auth=True, roles=("customer",))
def pay_proof(request, order_id):
    """用户确认已支付：系统自动通过并直接到账，无需管理员人工确认。"""
    data = body(request)
    with transaction.atomic():
        order = Order.objects.select_for_update().filter(id=order_id, user=request.user_obj).first()
        if order is None:
            raise ApiError("订单不存在", status=404)
        if order.pay_method == Order.PAY_CASH:
            raise ApiError("货到付款订单无需提交支付凭证")
        if order.pay_status == Order.PAY_PAID:
            raise ApiError("订单已支付")
        if order.status != Order.STATUS_CREATED:
            raise ApiError("当前订单状态无需提交支付凭证")
        order.pay_note = need_str(data, "payNote", max_length=128, required=False)
        order.pay_proof_url = need_str(data, "proofUrl", max_length=512, required=False)
        order.pay_status = Order.PAY_PAID
        order.status = Order.STATUS_PAID
        order.paid_at = datetime.now()
        order.reject_reason = ""
        for item in order.items.all():
            if item.dish_id:
                dish = Dish.objects.select_for_update().filter(id=item.dish_id).first()
                if dish:
                    dish.sales += item.quantity
                    dish.save(update_fields=["sales", "updated_at"])
        order.save(
            update_fields=[
                "pay_status",
                "status",
                "paid_at",
                "pay_note",
                "pay_proof_url",
                "reject_reason",
                "updated_at",
            ]
        )
        OrderEvent.objects.create(
            order=order,
            action="支付成功",
            from_status=Order.STATUS_CREATED,
            to_status=Order.STATUS_PAID,
            actor_role=request.user_obj.role,
            actor_name=_actor_name(request.user_obj),
            note=(
                ("支付凭证备注：" + order.pay_note)
                if order.pay_note
                else "提交支付凭证后系统自动确认到账"
            )[:255],
        )
    return ok(order=order.to_dict())


# ---------------------------------------------------------------- 管理员确认收款
@api(methods=("POST",), auth=True, roles=("admin",))
def confirm_payment(request, order_id):
    data = body(request)
    action = need_str(data, "action", max_length=16)
    with transaction.atomic():
        order = Order.objects.select_for_update().filter(id=order_id).first()
        if order is None:
            raise ApiError("订单不存在", status=404)
        if order.pay_method == Order.PAY_CASH:
            raise ApiError("货到付款订单无需确认在线收款")
        if order.pay_status == Order.PAY_PAID:
            raise ApiError("该订单已确认到账")
        if action == "approve":
            order.pay_status = Order.PAY_PAID
            order.status = Order.STATUS_PAID
            order.paid_at = datetime.now()
            order.reject_reason = ""
            for item in order.items.all():
                if item.dish_id:
                    dish = Dish.objects.select_for_update().filter(id=item.dish_id).first()
                    if dish:
                        dish.sales += item.quantity
                        dish.save(update_fields=["sales", "updated_at"])
            order.save(update_fields=["pay_status", "status", "paid_at", "reject_reason", "updated_at"])
            OrderEvent.objects.create(
                order=order,
                action="确认到账",
                from_status=Order.STATUS_CREATED,
                to_status=Order.STATUS_PAID,
                actor_role=request.user_obj.role,
                actor_name=_actor_name(request.user_obj),
                note="平台确认收款到账",
            )
            message = "已确认到账"
        elif action == "reject":
            reason = need_str(data, "reason", max_length=128, required=False)
            if not reason:
                raise ApiError("驳回请填写原因")
            order.pay_status = Order.PAY_UNPAID
            order.reject_reason = reason
            order.save(update_fields=["pay_status", "reject_reason", "updated_at"])
            OrderEvent.objects.create(
                order=order,
                action="驳回支付凭证",
                from_status=order.status,
                to_status=order.status,
                actor_role=request.user_obj.role,
                actor_name=_actor_name(request.user_obj),
                note=reason[:255],
            )
            message = "已驳回，等待用户重新提交凭证"
        else:
            raise ApiError("操作不正确")
    print(f"[ORDER] 收款确认 {order.order_no}: {message}", flush=True)
    return ok(order=order.to_dict())


# ---------------------------------------------------------------- 状态流转与留痕
def _actor_name(user):
    return user.real_name or user.nickname or user.phone


def _set_status(order, to_status, actor, action_label, note=""):
    """更新状态 + 写入时间戳与事件留痕（需在事务内或单独保存）。"""
    prev = order.status
    order.status = to_status
    now = datetime.now()
    update_fields = ["status", "updated_at"]
    if to_status == Order.STATUS_ACCEPTED:
        order.accepted_at = now
        update_fields.append("accepted_at")
    elif to_status == Order.STATUS_READY:
        order.ready_at = now
        update_fields.append("ready_at")
    elif to_status == Order.STATUS_DELIVERED:
        order.delivered_at = now
        update_fields.append("delivered_at")
    elif to_status == Order.STATUS_SETTLED:
        order.settled_at = now
        update_fields.append("settled_at")
    elif to_status == Order.STATUS_CANCELLED:
        order.cancelled_at = now
        update_fields.append("cancelled_at")
    order.save(update_fields=update_fields)
    OrderEvent.objects.create(
        order=order,
        action=action_label,
        from_status=prev,
        to_status=to_status,
        actor_role=actor.role if actor else "system",
        actor_name=_actor_name(actor) if actor else "系统",
        note=(note or "")[:255],
    )


MERCHANT_TRANSITIONS = {
    "accept": (Order.STATUS_PAID, Order.STATUS_ACCEPTED, "商家接单"),
    "prepare": (Order.STATUS_ACCEPTED, Order.STATUS_PREPARING, "开始备餐"),
    "ready": (Order.STATUS_PREPARING, Order.STATUS_READY, "备餐完成"),
}

ADMIN_TRANSITIONS = {
    "accept": (Order.STATUS_PAID, Order.STATUS_ACCEPTED, "平台代接单"),
    "prepare": (Order.STATUS_ACCEPTED, Order.STATUS_PREPARING, "平台代开始备餐"),
    "ready": (Order.STATUS_PREPARING, Order.STATUS_READY, "平台代完成备餐"),
    "deliver": (Order.STATUS_READY, Order.STATUS_DELIVERING, "开始配送"),
    "delivered": (Order.STATUS_DELIVERING, Order.STATUS_DELIVERED, "已送达"),
}


def _cancel_order(order, actor, action_label, note=""):
    """取消订单：归还库存；已在线到账的自动生成待审核退款单。需在事务内调用。"""
    if order.status not in (
        Order.STATUS_PAID,
        Order.STATUS_ACCEPTED,
        Order.STATUS_PREPARING,
        Order.STATUS_READY,
    ):
        raise ApiError("当前订单状态不能取消")
    _restore_order_stock(order)
    prev = order.status
    order.status = Order.STATUS_CANCELLED
    order.cancelled_at = datetime.now()
    order.reject_reason = note[:128] if note else ""
    order.save(update_fields=["status", "cancelled_at", "reject_reason", "updated_at"])
    OrderEvent.objects.create(
        order=order,
        action=action_label,
        from_status=prev,
        to_status=Order.STATUS_CANCELLED,
        actor_role=actor.role,
        actor_name=_actor_name(actor),
        note=(note or "")[:255],
    )
    if (
        order.pay_method != Order.PAY_CASH
        and order.pay_status == Order.PAY_PAID
        and not order.refunds.filter(status=Refund.STATUS_PENDING).exists()
    ):
        Refund.objects.create(
            order=order,
            amount_cents=order.total_cents,
            reason=note or "订单取消，自动生成退款单",
            requested_by=_actor_name(actor) + "（" + actor.role + "）",
        )


@api(methods=("POST",), auth=True, roles=("merchant",))
def merchant_status(request, order_id):
    """商家推进订单：接单 / 开始备餐 / 备餐完成 / 取消。"""
    data = body(request)
    action = need_str(data, "action", max_length=16)
    note = need_str(data, "note", max_length=255, required=False)
    shop = Restaurant.objects.filter(owner=request.user_obj).first()
    if shop is None:
        raise ApiError("尚未提交饭店认证资料", status=404)
    with transaction.atomic():
        order = Order.objects.select_for_update().filter(id=order_id, restaurant=shop).first()
        if order is None:
            raise ApiError("订单不存在", status=404)
        if action == "cancel":
            _cancel_order(order, request.user_obj, "商家取消订单", note)
        else:
            rule = MERCHANT_TRANSITIONS.get(action)
            if rule is None:
                raise ApiError("操作不正确")
            from_status, to_status, label = rule
            if order.status != from_status:
                raise ApiError(
                    f"当前状态为「{Order.STATUS_TEXT.get(order.status, order.status)}」，不能执行该操作"
                )
            _set_status(order, to_status, request.user_obj, label, note)
    return ok(order=order.to_dict())


@api(methods=("POST",), auth=True, roles=("admin",))
def admin_status(request, order_id):
    """管理员推进/兜底：代接单、代备餐、开始配送、已送达、支付结算、取消。"""
    data = body(request)
    action = need_str(data, "action", max_length=16)
    note = need_str(data, "note", max_length=255, required=False)
    with transaction.atomic():
        order = Order.objects.select_for_update().filter(id=order_id).first()
        if order is None:
            raise ApiError("订单不存在", status=404)
        if action == "cancel":
            _cancel_order(order, request.user_obj, "平台取消订单", note)
        elif action == "settle":
            if order.status != Order.STATUS_DELIVERED:
                raise ApiError("只有「已送达」的订单可以结算")
            if order.pay_method == Order.PAY_CASH and order.pay_status != Order.PAY_PAID:
                order.pay_status = Order.PAY_PAID
                order.paid_at = datetime.now()
                order.save(update_fields=["pay_status", "paid_at"])
            config = PlatformConfig.load()
            base = max(0, order.subtotal_cents - order.discount_cents)
            fee = int(round(base * (config.commission_rate or 0) / 100.0))
            order.platform_fee_cents = fee
            order.merchant_income_cents = order.total_cents - fee
            _set_status(order, Order.STATUS_SETTLED, request.user_obj, "支付结算", note)
            order.save(update_fields=["platform_fee_cents", "merchant_income_cents"])
        else:
            rule = ADMIN_TRANSITIONS.get(action)
            if rule is None:
                raise ApiError("操作不正确")
            from_status, to_status, label = rule
            if order.status != from_status:
                raise ApiError(
                    f"当前状态为「{Order.STATUS_TEXT.get(order.status, order.status)}」，不能执行该操作"
                )
            _set_status(order, to_status, request.user_obj, label, note)
            if to_status == Order.STATUS_DELIVERED:
                finalize_prediction(order, order.delivered_at or datetime.now())
    return ok(order=order.to_dict())


# ---------------------------------------------------------------- 退款 / 异常
def check_refund(order):
    if order.status in (Order.STATUS_CREATED, Order.STATUS_CANCELLED):
        raise ApiError("当前订单状态无需申请退款")
    if order.status == Order.STATUS_REVIEWED:
        raise ApiError("订单已完成并评价，无法申请退款")
    if order.pay_method == Order.PAY_CASH and order.pay_status != Order.PAY_PAID:
        raise ApiError("货到付款订单尚未付款，无需退款")
    if order.refunds.filter(status=Refund.STATUS_PENDING).exists():
        raise ApiError("已有待审核的退款申请，请耐心等待")


@api(methods=("POST",), auth=True, roles=("customer",))
def request_refund(request, order_id):
    data = body(request)
    reason = need_str(data, "reason", max_length=255)
    order = Order.objects.filter(id=order_id, user=request.user_obj).first()
    if order is None:
        raise ApiError("订单不存在", status=404)
    check_refund(order)
    refund = Refund.objects.create(
        order=order,
        amount_cents=order.total_cents,
        reason=reason,
        requested_by=_actor_name(request.user_obj) + "（食客）",
    )
    OrderEvent.objects.create(
        order=order,
        action="申请退款",
        from_status=order.status,
        to_status=order.status,
        actor_role=request.user_obj.role,
        actor_name=_actor_name(request.user_obj),
        note=reason[:255],
    )
    return ok(refund=refund.to_dict())


@api(methods=("POST",), auth=True)
def report_issue(request, order_id):
    """食客/商家/管理员提报异常（超时/缺货/洒漏/骑手异常/其他）。"""
    data = body(request)
    issue_type = need_str(data, "issueType", max_length=24)
    if issue_type not in OrderIssue.TYPE_TEXT:
        raise ApiError("异常类型不正确")
    description = need_str(data, "description", max_length=255, required=False)
    order = (
        Order.objects.select_related("restaurant", "rider", "rider__user")
        .filter(id=order_id)
        .first()
    )
    if order is None:
        raise ApiError("订单不存在", status=404)
    user = request.user_obj
    allowed = (
        user.role == User.ROLE_ADMIN
        or (user.role == User.ROLE_CUSTOMER and order.user_id == user.id)
        or (user.role == User.ROLE_MERCHANT and order.restaurant.owner_id == user.id)
        or (
            user.role == User.ROLE_RIDER
            and order.rider_id
            and order.rider.user_id == user.id
        )
    )
    if not allowed:
        raise ApiError("无权对该订单提报异常", status=403)
    issue = OrderIssue.objects.create(
        order=order,
        issue_type=issue_type,
        description=description,
        reporter_role=user.role,
        reporter_name=_actor_name(user),
    )
    OrderEvent.objects.create(
        order=order,
        action="提报异常",
        from_status=order.status,
        to_status=order.status,
        actor_role=user.role,
        actor_name=_actor_name(user),
        note=(OrderIssue.TYPE_TEXT.get(issue_type, issue_type) + ("：" + description if description else ""))[:255],
    )
    return ok(issue=issue.to_dict())


@api(methods=("GET",), auth=True, roles=("admin",))
def admin_refunds(request):
    status = request.GET.get("status", "")
    qs = Refund.objects.select_related("order").order_by("-created_at")
    if status in Refund.STATUS_TEXT:
        qs = qs.filter(status=status)
    return ok(refunds=[refund.to_dict() for refund in qs[:200]])


@api(methods=("POST",), auth=True, roles=("admin",))
def admin_refund_handle(request, refund_id):
    data = body(request)
    action = need_str(data, "action", max_length=16)
    note = need_str(data, "note", max_length=255, required=False)
    with transaction.atomic():
        refund = (
            Refund.objects.select_for_update().select_related("order").filter(id=refund_id).first()
        )
        if refund is None:
            raise ApiError("退款单不存在", status=404)
        if refund.status != Refund.STATUS_PENDING:
            raise ApiError("该退款单已处理")
        order = Order.objects.select_for_update().get(id=refund.order_id)
        actor = request.user_obj
        if action == "approve":
            note = note or "同意退款，按原支付方式线下退回"
            refund.status = Refund.STATUS_APPROVED
            refund.handled_by = _actor_name(actor)
            refund.handle_note = note
            refund.handled_at = datetime.now()
            refund.save(update_fields=["status", "handled_by", "handle_note", "handled_at"])
            if order.status in (
                Order.STATUS_PAID,
                Order.STATUS_ACCEPTED,
                Order.STATUS_PREPARING,
                Order.STATUS_READY,
            ):
                _restore_order_stock(order)
                prev = order.status
                order.status = Order.STATUS_CANCELLED
                order.cancelled_at = datetime.now()
                order.reject_reason = "退款通过：" + note[:100]
                order.save(update_fields=["status", "cancelled_at", "reject_reason", "updated_at"])
                OrderEvent.objects.create(
                    order=order,
                    action="退款通过并取消订单",
                    from_status=prev,
                    to_status=Order.STATUS_CANCELLED,
                    actor_role=actor.role,
                    actor_name=_actor_name(actor),
                    note=note[:255],
                )
            else:
                OrderEvent.objects.create(
                    order=order,
                    action="退款通过",
                    from_status=order.status,
                    to_status=order.status,
                    actor_role=actor.role,
                    actor_name=_actor_name(actor),
                    note=note[:255],
                )
        elif action == "reject":
            if not note:
                raise ApiError("驳回请填写原因")
            refund.status = Refund.STATUS_REJECTED
            refund.handled_by = _actor_name(actor)
            refund.handle_note = note
            refund.handled_at = datetime.now()
            refund.save(update_fields=["status", "handled_by", "handle_note", "handled_at"])
            OrderEvent.objects.create(
                order=order,
                action="退款驳回",
                from_status=order.status,
                to_status=order.status,
                actor_role=actor.role,
                actor_name=_actor_name(actor),
                note=note[:255],
            )
        else:
            raise ApiError("操作不正确")
    return ok(refund=refund.to_dict())


@api(methods=("GET",), auth=True, roles=("admin",))
def admin_issues(request):
    status = request.GET.get("status", "")
    qs = OrderIssue.objects.select_related("order").order_by("-created_at")
    if status in OrderIssue.STATUS_TEXT:
        qs = qs.filter(status=status)
    return ok(issues=[issue.to_dict() for issue in qs[:200]])


@api(methods=("POST",), auth=True, roles=("admin",))
def admin_issue_resolve(request, issue_id):
    data = body(request)
    resolution = need_str(data, "resolution", max_length=255)
    issue = OrderIssue.objects.select_related("order").filter(id=issue_id).first()
    if issue is None:
        raise ApiError("异常单不存在", status=404)
    if issue.status == OrderIssue.STATUS_RESOLVED:
        raise ApiError("该异常单已处理")
    issue.status = OrderIssue.STATUS_RESOLVED
    issue.resolution = resolution
    issue.resolver_name = _actor_name(request.user_obj)
    issue.resolved_at = datetime.now()
    issue.save(update_fields=["status", "resolution", "resolver_name", "resolved_at"])
    OrderEvent.objects.create(
        order=issue.order,
        action="异常处理完成",
        from_status=issue.order.status,
        to_status=issue.order.status,
        actor_role=request.user_obj.role,
        actor_name=_actor_name(request.user_obj),
        note=resolution[:255],
    )
    return ok(issue=issue.to_dict())
