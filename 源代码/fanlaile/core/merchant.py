"""饭店入驻、骑手申请，以及管理员审核与平台配置接口。"""
from django.contrib.auth.hashers import make_password
from django.db.models import Q

from .accounts import (
    NAME_RE,
    PHONE_RE,
    consume_verification,
    validate_password_pair,
)
from .auth import ApiError, api, body, issue_token, need_str, ok, to_int
from .models import AuthToken, PlatformConfig, Restaurant, Rider, User

RESTAURANT_CATEGORIES = ["中式快餐", "盖浇饭", "面食粉面", "炸鸡汉堡", "饮品甜品", "烧烤夜宵", "轻食沙拉"]
VEHICLE_TYPES = ["电动车", "摩托车", "自行车"]


# ---------------------------------------------------------------- 饭店
@api(methods=("POST",))
def apply(request):
    """饭店入驻：注册店主账号并提交认证资料（待管理员审核）。"""
    data = body(request)
    phone = need_str(data, "phone", max_length=11)
    contact = need_str(data, "realName", max_length=32)
    password = validate_password_pair(data)
    name = need_str(data, "name", max_length=64)
    category = need_str(data, "category", max_length=32, required=False, default="中式快餐")
    address = need_str(data, "address", max_length=200)
    store_phone = need_str(data, "storePhone", max_length=20)
    license_no = need_str(data, "licenseNo", max_length=64)
    business_hours = need_str(data, "businessHours", max_length=64, required=False, default="09:00-21:00")
    description = need_str(data, "description", max_length=255, required=False)
    license_image = need_str(data, "licenseImage", max_length=512, required=False)
    logo_url = need_str(data, "logoUrl", max_length=512, required=False)

    if not PHONE_RE.match(phone):
        raise ApiError("手机号格式不正确")
    if not NAME_RE.match(contact):
        raise ApiError("请输入 2-20 位联系人姓名")
    if not PHONE_RE.match(store_phone) and not store_phone.startswith("0"):
        raise ApiError("门店电话格式不正确")
    if User.objects.filter(phone=phone).exists():
        raise ApiError("该手机号已注册，请直接登录")
    consume_verification(data)

    user = User.objects.create(
        username=phone,
        phone=phone,
        role=User.ROLE_MERCHANT,
        real_name=contact,
        nickname=name,
        password=make_password(password),
    )
    restaurant = Restaurant.objects.create(
        owner=user,
        name=name,
        category=category,
        address=address,
        phone=store_phone,
        business_hours=business_hours,
        description=description,
        logo_url=logo_url,
        license_no=license_no,
        license_image=license_image,
        status=Restaurant.STATUS_PENDING,
    )
    return ok(token=issue_token(user), user=user.to_dict(), restaurant=restaurant.to_dict())


@api(methods=("GET",), auth=True, roles=("merchant",))
def profile(request):
    restaurant = Restaurant.objects.filter(owner=request.user_obj).first()
    if restaurant is None:
        raise ApiError("尚未提交饭店认证资料", status=404)
    return ok(restaurant=restaurant.to_dict())


@api(methods=("POST", "PUT"), auth=True, roles=("merchant",))
def update_profile(request):
    """修改门店基础资料（名称、地址、电话、营业时间、简介、图片）；认证状态只能管理员改。"""
    restaurant = Restaurant.objects.filter(owner=request.user_obj).first()
    if restaurant is None:
        raise ApiError("尚未提交饭店认证资料", status=404)
    data = body(request)
    fields = []
    if "name" in data:
        restaurant.name = need_str(data, "name", max_length=64)
        fields.append("name")
    if "category" in data:
        restaurant.category = need_str(data, "category", max_length=32)
        fields.append("category")
    if "address" in data:
        restaurant.address = need_str(data, "address", max_length=200)
        fields.append("address")
    if "phone" in data:
        restaurant.phone = need_str(data, "phone", max_length=20)
        fields.append("phone")
    if "businessHours" in data:
        restaurant.business_hours = need_str(data, "businessHours", max_length=64, required=False)
        fields.append("business_hours")
    if "description" in data:
        restaurant.description = need_str(data, "description", max_length=255, required=False)
        fields.append("description")
    if "logoUrl" in data:
        restaurant.logo_url = need_str(data, "logoUrl", max_length=512, required=False)
        fields.append("logo_url")
    if "coverUrl" in data:
        restaurant.cover_url = need_str(data, "coverUrl", max_length=512, required=False)
        fields.append("cover_url")
    if fields:
        restaurant.save(update_fields=fields + ["updated_at"])
    return ok(restaurant=restaurant.to_dict())


@api(methods=("GET", "POST"), auth=True, roles=("merchant",))
def payment_codes(request):
    """商家收款码：查看 / 设置本店微信、支付宝收款码（食客支付时优先展示本店收款码）。"""
    restaurant = Restaurant.objects.filter(owner=request.user_obj).first()
    if restaurant is None:
        raise ApiError("尚未提交饭店认证资料", status=404)
    if request.method == "POST":
        if restaurant.status != Restaurant.STATUS_APPROVED:
            raise ApiError("饭店尚未通过认证，暂不能设置收款码", status=403)
        data = body(request)
        wechat = need_str(data, "payWechatQr", max_length=512, required=False)
        alipay = need_str(data, "payAlipayQr", max_length=512, required=False)
        for label, value in (("微信", wechat), ("支付宝", alipay)):
            if value and not (
                value.startswith("/fanlaile/media/")
                or value.startswith("http://")
                or value.startswith("https://")
            ):
                raise ApiError(f"{label}收款码图片地址不正确，请重新上传")
        restaurant.pay_wechat_qr = wechat
        restaurant.pay_alipay_qr = alipay
        restaurant.save(update_fields=["pay_wechat_qr", "pay_alipay_qr", "updated_at"])
    config = PlatformConfig.load()
    return ok(
        payment={
            "restaurantId": restaurant.id,
            "restaurantName": restaurant.name,
            "payWechatQr": restaurant.pay_wechat_qr,
            "payAlipayQr": restaurant.pay_alipay_qr,
            "platformWechatConfigured": bool(config.pay_wechat_qr),
            "platformAlipayConfigured": bool(config.pay_alipay_qr),
        }
    )


# ---------------------------------------------------------------- 骑手
@api(methods=("POST",))
def rider_apply(request):
    """骑手申请：注册骑手账号并提交实名资料（真实姓名 + 手机号验证，不采集身份证号）。"""
    data = body(request)
    phone = need_str(data, "phone", max_length=11)
    real_name = need_str(data, "realName", max_length=32)
    vehicle_type = need_str(data, "vehicleType", max_length=16, required=False, default="电动车")
    password = validate_password_pair(data)

    if not PHONE_RE.match(phone):
        raise ApiError("手机号格式不正确")
    if not NAME_RE.match(real_name):
        raise ApiError("请输入 2-20 位真实姓名")
    if vehicle_type not in VEHICLE_TYPES:
        raise ApiError("交通工具类型不正确")
    if User.objects.filter(phone=phone).exists():
        raise ApiError("该手机号已注册，请直接登录")
    consume_verification(data)

    user = User.objects.create(
        username=phone,
        phone=phone,
        role=User.ROLE_RIDER,
        real_name=real_name,
        nickname=real_name,
        password=make_password(password),
    )
    rider = Rider.objects.create(
        user=user,
        real_name=real_name,
        id_card_no="",
        vehicle_type=vehicle_type,
        status=Rider.STATUS_PENDING,
    )
    return ok(token=issue_token(user), user=user.to_dict(), rider=rider.to_dict())


@api(methods=("GET",), auth=True, roles=("rider",))
def rider_profile(request):
    rider = Rider.objects.filter(user=request.user_obj).first()
    if rider is None:
        raise ApiError("尚未提交骑手申请", status=404)
    return ok(rider=rider.to_dict())


# ---------------------------------------------------------------- 管理员
@api(methods=("GET",), auth=True, roles=("admin",))
def admin_users(request):
    role = request.GET.get("role", "")
    status = request.GET.get("status", "")
    keyword = request.GET.get("keyword", "").strip()
    qs = User.objects.all().order_by("-id")
    if role in User.ROLE_TEXT:
        qs = qs.filter(role=role)
    if status == "active":
        qs = qs.filter(is_active=True)
    elif status == "disabled":
        qs = qs.filter(is_active=False)
    if keyword:
        qs = qs.filter(
            Q(phone__icontains=keyword) | Q(nickname__icontains=keyword) | Q(real_name__icontains=keyword)
        )
    return ok(users=[u.to_dict() for u in qs[:200]])


@api(methods=("POST",), auth=True, roles=("admin",))
def admin_user_status(request, user_id):
    data = body(request)
    active = data.get("active")
    if not isinstance(active, bool):
        raise ApiError("参数 active 需为布尔值")
    target = User.objects.filter(id=user_id).first()
    if target is None:
        raise ApiError("账号不存在", status=404)
    if target.id == request.user_obj.id and not active:
        raise ApiError("不能停用自己的账号")
    target.is_active = active
    target.save(update_fields=["is_active"])
    if not active:
        AuthToken.objects.filter(user=target).delete()  # 停用后立即下线
    return ok(user=target.to_dict())


@api(methods=("GET",), auth=True, roles=("admin",))
def admin_merchants(request):
    status = request.GET.get("status", "")
    qs = Restaurant.objects.select_related("owner").all().order_by("-created_at")
    if status in Restaurant.STATUS_TEXT:
        qs = qs.filter(status=status)
    return ok(restaurants=[r.to_dict() for r in qs[:200]])


@api(methods=("POST",), auth=True, roles=("admin",))
def admin_merchant_review(request, restaurant_id):
    data = body(request)
    action = need_str(data, "action", max_length=16)
    reason = need_str(data, "reason", max_length=255, required=False)
    restaurant = Restaurant.objects.select_related("owner").filter(id=restaurant_id).first()
    if restaurant is None:
        raise ApiError("饭店不存在", status=404)
    if action == "approve":
        restaurant.status = Restaurant.STATUS_APPROVED
        restaurant.reject_reason = ""
    elif action == "reject":
        if not reason:
            raise ApiError("驳回请填写原因")
        restaurant.status = Restaurant.STATUS_REJECTED
        restaurant.reject_reason = reason
    elif action == "disable":
        restaurant.status = Restaurant.STATUS_DISABLED
    else:
        raise ApiError("审核动作不正确")
    restaurant.save(update_fields=["status", "reject_reason", "updated_at"])
    return ok(restaurant=restaurant.to_dict())


@api(methods=("GET",), auth=True, roles=("admin",))
def admin_riders(request):
    status = request.GET.get("status", "")
    qs = Rider.objects.select_related("user").all().order_by("-created_at")
    if status in Rider.STATUS_TEXT:
        qs = qs.filter(status=status)
    return ok(riders=[r.to_dict() for r in qs[:200]])


@api(methods=("POST",), auth=True, roles=("admin",))
def admin_rider_review(request, rider_id):
    data = body(request)
    action = need_str(data, "action", max_length=16)
    reason = need_str(data, "reason", max_length=255, required=False)
    rider = Rider.objects.select_related("user").filter(id=rider_id).first()
    if rider is None:
        raise ApiError("骑手不存在", status=404)
    if action == "approve":
        rider.status = Rider.STATUS_APPROVED
        rider.reject_reason = ""
    elif action == "reject":
        if not reason:
            raise ApiError("驳回请填写原因")
        rider.status = Rider.STATUS_REJECTED
        rider.reject_reason = reason
    elif action == "disable":
        rider.status = Rider.STATUS_DISABLED
        rider.online = False
    else:
        raise ApiError("审核动作不正确")
    rider.save(update_fields=["status", "reject_reason", "online", "updated_at"])
    return ok(rider=rider.to_dict())


@api(methods=("GET", "POST", "PUT"), auth=True, roles=("admin",))
def admin_settings(request):
    config = PlatformConfig.load()
    if request.method == "GET":
        return ok(config=config.to_dict())
    data = body(request)
    if "commissionRate" in data:
        raw = data.get("commissionRate")
        if isinstance(raw, bool):
            raise ApiError("抽成比例需为数字")
        try:
            rate = float(raw)
        except (TypeError, ValueError):
            raise ApiError("抽成比例需为数字")
        if rate < 0 or rate > 50:
            raise ApiError("抽成比例应在 0-50 之间")
        config.commission_rate = round(rate, 2)
    if "servicePhone" in data:
        config.service_phone = need_str(data, "servicePhone", max_length=32, required=False)
    if "payWechatQr" in data:
        config.pay_wechat_qr = need_str(data, "payWechatQr", max_length=512, required=False)
    if "payAlipayQr" in data:
        config.pay_alipay_qr = need_str(data, "payAlipayQr", max_length=512, required=False)
    int_fields = [
        ("deliveryBaseFeeCents", "delivery_base_fee_cents", 0, 100000),
        ("deliveryPerKmCents", "delivery_per_km_cents", 0, 100000),
        ("deliveryFreeThresholdCents", "delivery_free_threshold_cents", 0, 1000000),
        ("deliveryPeakFeeCents", "delivery_peak_fee_cents", 0, 100000),
    ]
    for key, field, low, high in int_fields:
        if key in data:
            setattr(config, field, to_int(data.get(key), key, minimum=low, maximum=high))
    if "deliveryBaseKm" in data:
        raw = data.get("deliveryBaseKm")
        if isinstance(raw, bool):
            raise ApiError("起步公里数需为数字")
        try:
            km = float(raw)
        except (TypeError, ValueError):
            raise ApiError("起步公里数需为数字")
        if km <= 0 or km > 50:
            raise ApiError("起步公里数应在 0-50 之间")
        config.delivery_base_km = round(km, 2)
    config.save()
    return ok(config=config.to_dict())
