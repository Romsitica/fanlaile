"""饭来了 · 核心模型。

阶段 1：账户、登录令牌、饭店、骑手、平台配置、短信/图形验证码与限流。
阶段 2：菜品分类/菜品/优惠活动。
阶段 3：订单与订单菜品。
阶段 4：订单事件留痕、异常单、退款单。
"""
from datetime import datetime

from django.contrib.auth.models import AbstractUser
from django.db import models


class User(AbstractUser):
    """平台账户：管理员 / 饭店 / 食客 / 骑手 共用一张表，用 role 区分。"""

    ROLE_ADMIN = "admin"
    ROLE_MERCHANT = "merchant"
    ROLE_CUSTOMER = "customer"
    ROLE_RIDER = "rider"

    ROLE_TEXT = {
        ROLE_ADMIN: "管理员",
        ROLE_MERCHANT: "饭店",
        ROLE_CUSTOMER: "食客",
        ROLE_RIDER: "骑手",
    }

    phone = models.CharField("手机号", max_length=20, unique=True)
    nickname = models.CharField("昵称", max_length=32, blank=True)
    role = models.CharField("角色", max_length=16, default=ROLE_CUSTOMER)
    avatar_url = models.CharField("头像", max_length=512, blank=True)
    real_name = models.CharField("实名姓名", max_length=32, blank=True)
    id_card_no = models.CharField("身份证号", max_length=18, blank=True, default="")

    class Meta:
        db_table = "fl_user"
        verbose_name = "平台账户"
        verbose_name_plural = "平台账户"

    def __str__(self):
        return f"{self.nickname or self.phone}({self.phone})"

    @property
    def role_text(self):
        return self.ROLE_TEXT.get(self.role, self.role)

    def to_dict(self):
        return {
            "id": self.id,
            "phone": self.phone,
            "nickname": self.nickname or self.real_name or self.phone,
            "realName": self.real_name,
            "avatarUrl": self.avatar_url,
            "role": self.role,
            "roleText": self.role_text,
            "active": self.is_active,
            "isAdmin": self.role == self.ROLE_ADMIN or self.is_superuser,
            "createdAt": self.date_joined.strftime("%Y-%m-%d %H:%M:%S"),
        }


class AuthToken(models.Model):
    """登录令牌：前端通过 Authorization: Bearer <key> 携带。"""

    key = models.CharField(max_length=64, primary_key=True)
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="tokens")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "fl_auth_token"


class Restaurant(models.Model):
    """饭店（商家）：认证通过后才能经营。"""

    STATUS_PENDING = "pending"
    STATUS_APPROVED = "approved"
    STATUS_REJECTED = "rejected"
    STATUS_DISABLED = "disabled"

    STATUS_TEXT = {
        STATUS_PENDING: "待审核",
        STATUS_APPROVED: "已认证",
        STATUS_REJECTED: "已驳回",
        STATUS_DISABLED: "已停用",
    }

    owner = models.OneToOneField(User, on_delete=models.CASCADE, related_name="restaurant")
    name = models.CharField("饭店名称", max_length=64)
    category = models.CharField("经营品类", max_length=32, default="中式快餐")
    address = models.CharField("门店地址", max_length=200)
    phone = models.CharField("门店电话", max_length=20)
    business_hours = models.CharField("营业时间", max_length=64, blank=True, default="09:00-21:00")
    description = models.CharField("简介", max_length=255, blank=True, default="")
    logo_url = models.CharField("Logo", max_length=512, blank=True, default="")
    cover_url = models.CharField("门头图", max_length=512, blank=True, default="")
    license_no = models.CharField("食品经营许可证号", max_length=64)
    license_image = models.CharField("许可证照片", max_length=512, blank=True, default="")
    pay_wechat_qr = models.CharField("微信收款码", max_length=512, blank=True, default="")
    pay_alipay_qr = models.CharField("支付宝收款码", max_length=512, blank=True, default="")
    status = models.CharField("认证状态", max_length=16, default=STATUS_PENDING)
    reject_reason = models.CharField("驳回原因", max_length=255, blank=True, default="")
    rating_avg = models.FloatField("评分均值", default=0)
    rating_count = models.IntegerField("评价数", default=0)
    lat = models.FloatField("纬度", null=True, blank=True)
    lng = models.FloatField("经度", null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "fl_restaurant"
        ordering = ["-created_at"]
        verbose_name = "饭店"
        verbose_name_plural = "饭店"

    def __str__(self):
        return self.name

    def to_dict(self):
        return {
            "id": self.id,
            "ownerId": self.owner_id,
            "ownerPhone": self.owner.phone,
            "ownerName": self.owner.real_name or self.owner.nickname,
            "name": self.name,
            "category": self.category,
            "address": self.address,
            "phone": self.phone,
            "businessHours": self.business_hours,
            "description": self.description,
            "logoUrl": self.logo_url,
            "coverUrl": self.cover_url,
            "licenseNo": self.license_no,
            "licenseImage": self.license_image,
            "status": self.status,
            "statusText": self.STATUS_TEXT.get(self.status, self.status),
            "rejectReason": self.reject_reason,
            "ratingAvg": round(self.rating_avg or 0, 2),
            "ratingCount": self.rating_count,
            "lat": self.lat,
            "lng": self.lng,
            "createdAt": self.created_at.strftime("%Y-%m-%d %H:%M:%S") if self.created_at else "",
        }


class Rider(models.Model):
    """骑手：管理员审核通过后可接单配送。"""

    STATUS_PENDING = "pending"
    STATUS_APPROVED = "approved"
    STATUS_REJECTED = "rejected"
    STATUS_DISABLED = "disabled"

    STATUS_TEXT = Restaurant.STATUS_TEXT

    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name="rider")
    real_name = models.CharField("真实姓名", max_length=32)
    id_card_no = models.CharField("身份证号", max_length=18)
    vehicle_type = models.CharField("交通工具", max_length=16, default="电动车")
    status = models.CharField("审核状态", max_length=16, default=STATUS_PENDING)
    reject_reason = models.CharField("驳回原因", max_length=255, blank=True, default="")
    online = models.BooleanField("在线接单", default=False)
    lat = models.FloatField("最近纬度", null=True, blank=True)
    lng = models.FloatField("最近经度", null=True, blank=True)
    last_location_at = models.DateTimeField("最近定位时间", null=True, blank=True)
    rating_avg = models.FloatField("评分均值", default=0)
    rating_count = models.IntegerField("评价数", default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "fl_rider"
        ordering = ["-created_at"]
        verbose_name = "骑手"
        verbose_name_plural = "骑手"

    def __str__(self):
        return self.real_name

    def to_dict(self):
        return {
            "id": self.id,
            "userId": self.user_id,
            "phone": self.user.phone,
            "realName": self.real_name,
            "vehicleType": self.vehicle_type,
            "status": self.status,
            "statusText": self.STATUS_TEXT.get(self.status, self.status),
            "rejectReason": self.reject_reason,
            "online": self.online,
            "ratingAvg": round(self.rating_avg or 0, 2),
            "ratingCount": self.rating_count,
            "createdAt": self.created_at.strftime("%Y-%m-%d %H:%M:%S") if self.created_at else "",
        }


class PlatformConfig(models.Model):
    """平台级配置（单例 pk=1）。"""

    commission_rate = models.FloatField("平台抽成比例(%)", default=8.0)
    service_phone = models.CharField("客服电话", max_length=32, blank=True, default="")
    # 个人收款码（管理员上传，微信/支付宝各一张）
    pay_wechat_qr = models.CharField("微信收款码", max_length=512, blank=True, default="")
    pay_alipay_qr = models.CharField("支付宝收款码", max_length=512, blank=True, default="")
    # 配送费规则
    delivery_base_fee_cents = models.IntegerField("起步配送费(分)", default=300)
    delivery_base_km = models.FloatField("起步公里数", default=3.0)
    delivery_per_km_cents = models.IntegerField("超出每公里加价(分)", default=100)
    delivery_free_threshold_cents = models.IntegerField("满额免配送费门槛(分)", default=3000)
    delivery_peak_fee_cents = models.IntegerField("高峰时段加价(分)", default=100)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "fl_platform_config"
        verbose_name = "平台配置"
        verbose_name_plural = "平台配置"

    @classmethod
    def load(cls):
        obj, _ = cls.objects.get_or_create(pk=1)
        return obj

    def to_dict(self):
        return {
            "commissionRate": self.commission_rate,
            "servicePhone": self.service_phone,
            "payWechatQr": self.pay_wechat_qr,
            "payAlipayQr": self.pay_alipay_qr,
            "deliveryBaseFeeCents": self.delivery_base_fee_cents,
            "deliveryBaseKm": self.delivery_base_km,
            "deliveryPerKmCents": self.delivery_per_km_cents,
            "deliveryFreeThresholdCents": self.delivery_free_threshold_cents,
            "deliveryPeakFeeCents": self.delivery_peak_fee_cents,
            "updatedAt": self.updated_at.strftime("%Y-%m-%d %H:%M:%S") if self.updated_at else "",
        }


class SmsCode(models.Model):
    """手机验证码：只存哈希，一次性使用，错误次数入库以便限次。"""

    phone = models.CharField("手机号", max_length=20, db_index=True)
    code_hash = models.CharField("验证码哈希", max_length=128)
    expires_at = models.DateTimeField("过期时间")
    used = models.BooleanField("已使用", default=False)
    attempts = models.IntegerField("错误次数", default=0)
    ip = models.CharField("来源 IP", max_length=64, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "fl_sms_code"
        ordering = ["-id"]


class Captcha(models.Model):
    """图形验证码：只存哈希，一次性使用。"""

    id = models.CharField(max_length=32, primary_key=True)
    code_hash = models.CharField(max_length=128)
    expires_at = models.DateTimeField(db_index=True)
    used = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "fl_captcha"
        ordering = ["-created_at"]


class RateLimit(models.Model):
    """限流计数（落库，多 worker 下限额准确）。"""

    key = models.CharField("计数键", max_length=120, primary_key=True)
    count = models.IntegerField("计数", default=0)
    expires_at = models.DateTimeField("过期时间", db_index=True)

    class Meta:
        db_table = "fl_rate_limit"


class DishCategory(models.Model):
    """菜品分类（每家饭店独立维护）。"""

    restaurant = models.ForeignKey(Restaurant, on_delete=models.CASCADE, related_name="categories")
    name = models.CharField("分类名", max_length=32)
    sort_order = models.IntegerField("排序", default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "fl_dish_category"
        ordering = ["sort_order", "id"]
        verbose_name = "菜品分类"
        verbose_name_plural = "菜品分类"

    def to_dict(self):
        return {"id": self.id, "restaurantId": self.restaurant_id, "name": self.name, "sortOrder": self.sort_order}


class Dish(models.Model):
    """菜品。"""

    STATUS_ON = "on"
    STATUS_OFF = "off"
    STATUS_TEXT = {STATUS_ON: "已上架", STATUS_OFF: "已下架"}

    restaurant = models.ForeignKey(Restaurant, on_delete=models.CASCADE, related_name="dishes")
    category = models.ForeignKey(
        DishCategory, on_delete=models.SET_NULL, null=True, blank=True, related_name="dishes"
    )
    name = models.CharField("菜品名", max_length=64)
    description = models.CharField("描述", max_length=255, blank=True, default="")
    price_cents = models.IntegerField("售价(分)", default=0)
    origin_price_cents = models.IntegerField("划线价(分)", null=True, blank=True)
    image_url = models.CharField("图片", max_length=512, blank=True, default="")
    stock = models.IntegerField("库存", default=99)
    sales = models.IntegerField("已售", default=0)
    sold_out = models.BooleanField("手动售罄", default=False)
    status = models.CharField("状态", max_length=8, default=STATUS_ON)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "fl_dish"
        ordering = ["-created_at"]
        verbose_name = "菜品"
        verbose_name_plural = "菜品"

    def __str__(self):
        return self.name

    @property
    def available(self):
        return self.status == self.STATUS_ON and not self.sold_out and self.stock > 0

    def to_dict(self):
        return {
            "id": self.id,
            "restaurantId": self.restaurant_id,
            "categoryId": self.category_id,
            "categoryName": self.category.name if self.category else "",
            "name": self.name,
            "description": self.description,
            "priceCents": self.price_cents,
            "originPriceCents": self.origin_price_cents or 0,
            "imageUrl": self.image_url,
            "stock": self.stock,
            "sales": self.sales,
            "soldOut": self.sold_out,
            "available": self.available,
            "status": self.status,
            "statusText": self.STATUS_TEXT.get(self.status, self.status),
            "createdAt": self.created_at.strftime("%Y-%m-%d %H:%M:%S") if self.created_at else "",
            "updatedAt": self.updated_at.strftime("%Y-%m-%d %H:%M:%S") if self.updated_at else "",
        }


class Promotion(models.Model):
    """优惠活动：满减 / 折扣 / 新客立减（同一饭店同类型只允许一个进行中）。"""

    TYPE_FULL_REDUCE = "full_reduce"
    TYPE_DISCOUNT = "discount"
    TYPE_NEW_CUSTOMER = "new_customer"

    TYPE_TEXT = {
        TYPE_FULL_REDUCE: "满减",
        TYPE_DISCOUNT: "折扣",
        TYPE_NEW_CUSTOMER: "新客立减",
    }

    STATUS_ON = "on"
    STATUS_OFF = "off"
    STATUS_TEXT = {STATUS_ON: "进行中", STATUS_OFF: "已停用"}

    restaurant = models.ForeignKey(Restaurant, on_delete=models.CASCADE, related_name="promotions")
    title = models.CharField("活动名称", max_length=64)
    promo_type = models.CharField("类型", max_length=16)
    threshold_cents = models.IntegerField("门槛(分)", default=0)
    reduce_cents = models.IntegerField("立减(分)", default=0)
    discount = models.FloatField("折扣(如8.5)", null=True, blank=True)
    status = models.CharField("状态", max_length=8, default=STATUS_ON)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "fl_promotion"
        ordering = ["-created_at"]
        verbose_name = "优惠活动"
        verbose_name_plural = "优惠活动"

    def to_dict(self):
        return {
            "id": self.id,
            "restaurantId": self.restaurant_id,
            "title": self.title,
            "promoType": self.promo_type,
            "promoTypeText": self.TYPE_TEXT.get(self.promo_type, self.promo_type),
            "thresholdCents": self.threshold_cents,
            "reduceCents": self.reduce_cents,
            "discount": self.discount,
            "status": self.status,
            "statusText": self.STATUS_TEXT.get(self.status, self.status),
            "summary": self.summary(),
            "createdAt": self.created_at.strftime("%Y-%m-%d %H:%M:%S") if self.created_at else "",
        }

    def summary(self):
        if self.promo_type == self.TYPE_FULL_REDUCE:
            return f"满{self.threshold_cents // 100}元减{self.reduce_cents // 100}元"
        if self.promo_type == self.TYPE_DISCOUNT:
            base = f"满{self.threshold_cents // 100}元" if self.threshold_cents else ""
            return f"{base}{self.discount}折"
        if self.promo_type == self.TYPE_NEW_CUSTOMER:
            return f"新客立减{self.reduce_cents // 100}元"
        return self.title


class Order(models.Model):
    """外卖订单：状态流转 created → paid → accepted → preparing → ready → delivering → delivered → settled → reviewed，分支 cancelled。"""

    STATUS_CREATED = "created"
    STATUS_PAID = "paid"
    STATUS_ACCEPTED = "accepted"
    STATUS_PREPARING = "preparing"
    STATUS_READY = "ready"
    STATUS_DELIVERING = "delivering"
    STATUS_DELIVERED = "delivered"
    STATUS_SETTLED = "settled"
    STATUS_REVIEWED = "reviewed"
    STATUS_CANCELLED = "cancelled"

    STATUS_TEXT = {
        STATUS_CREATED: "待支付",
        STATUS_PAID: "已支付",
        STATUS_ACCEPTED: "商家已接单",
        STATUS_PREPARING: "备餐中",
        STATUS_READY: "待取餐",
        STATUS_DELIVERING: "配送中",
        STATUS_DELIVERED: "已送达",
        STATUS_SETTLED: "已结算",
        STATUS_REVIEWED: "已评价",
        STATUS_CANCELLED: "已取消",
    }

    PAY_WECHAT_QR = "wechat_qr"
    PAY_ALIPAY_QR = "alipay_qr"
    PAY_CASH = "cash"
    PAY_TEXT = {
        PAY_WECHAT_QR: "微信收款码",
        PAY_ALIPAY_QR: "支付宝收款码",
        PAY_CASH: "货到付款",
    }

    PAY_UNPAID = "unpaid"
    PAY_SUBMITTED = "submitted"
    PAY_PAID = "paid"
    PAY_STATUS_TEXT = {
        PAY_UNPAID: "待支付",
        PAY_SUBMITTED: "待确认收款",
        PAY_PAID: "已到账",
    }

    order_no = models.CharField("订单号", max_length=32, unique=True)
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="orders")
    restaurant = models.ForeignKey(Restaurant, on_delete=models.PROTECT, related_name="orders")
    rider = models.ForeignKey(
        "Rider", on_delete=models.SET_NULL, null=True, blank=True, related_name="orders"
    )
    assigned_at = models.DateTimeField("指派骑手时间", null=True, blank=True)
    status = models.CharField("订单状态", max_length=16, default=STATUS_CREATED)
    pay_method = models.CharField("支付方式", max_length=16, default=PAY_WECHAT_QR)
    pay_status = models.CharField("支付状态", max_length=16, default=PAY_UNPAID)
    subtotal_cents = models.IntegerField("菜品小计(分)", default=0)
    delivery_fee_cents = models.IntegerField("配送费(分)", default=0)
    discount_cents = models.IntegerField("优惠金额(分)", default=0)
    total_cents = models.IntegerField("实付合计(分)", default=0)
    promotion_title = models.CharField("优惠快照", max_length=64, blank=True, default="")
    delivery_detail = models.CharField("配送费说明", max_length=255, blank=True, default="")
    distance_km = models.FloatField("配送距离(km)", null=True, blank=True)
    contact_name = models.CharField("收货人", max_length=32)
    contact_phone = models.CharField("收货电话", max_length=20)
    address_text = models.CharField("收货地址", max_length=200)
    lat = models.FloatField("纬度", null=True, blank=True)
    lng = models.FloatField("经度", null=True, blank=True)
    note = models.CharField("备注", max_length=128, blank=True, default="")
    pay_note = models.CharField("支付说明", max_length=128, blank=True, default="")
    pay_proof_url = models.CharField("支付凭证", max_length=512, blank=True, default="")
    reject_reason = models.CharField("驳回原因", max_length=128, blank=True, default="")
    paid_at = models.DateTimeField("到账时间", null=True, blank=True)
    accepted_at = models.DateTimeField("接单时间", null=True, blank=True)
    ready_at = models.DateTimeField("备餐完成时间", null=True, blank=True)
    delivered_at = models.DateTimeField("送达时间", null=True, blank=True)
    settled_at = models.DateTimeField("结算时间", null=True, blank=True)
    cancelled_at = models.DateTimeField("取消时间", null=True, blank=True)
    platform_fee_cents = models.IntegerField("平台抽成(分)", default=0)
    merchant_income_cents = models.IntegerField("商家收入(分)", default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "fl_order"
        ordering = ["-created_at"]
        verbose_name = "订单"
        verbose_name_plural = "订单"

    def __str__(self):
        return self.order_no

    @property
    def accept_timeout(self):
        """已支付但商家超过 15 分钟未接单。"""
        if self.status != self.STATUS_PAID:
            return False
        base = self.paid_at or self.created_at
        return bool(base and (datetime.now() - base).total_seconds() > 15 * 60)

    @property
    def delivery_timeout(self):
        """配送中超过 60 分钟未送达（以最近一次更新时间估算）。"""
        if self.status != self.STATUS_DELIVERING or not self.updated_at:
            return False
        return (datetime.now() - self.updated_at).total_seconds() > 60 * 60

    def to_dict(self):
        return {
            "id": self.id,
            "orderNo": self.order_no,
            "userId": self.user_id,
            "restaurantId": self.restaurant_id,
            "restaurantName": self.restaurant.name if self.restaurant else "",
            "restaurantAddress": self.restaurant.address if self.restaurant else "",
            "restaurantPhone": self.restaurant.phone if self.restaurant else "",
            "riderId": self.rider_id,
            "riderName": self.rider.real_name if self.rider else "",
            "riderPhone": self.rider.user.phone if self.rider else "",
            "assignedAt": self.assigned_at.strftime("%Y-%m-%d %H:%M:%S") if self.assigned_at else "",
            "status": self.status,
            "statusText": self.STATUS_TEXT.get(self.status, self.status),
            "payMethod": self.pay_method,
            "payMethodText": self.PAY_TEXT.get(self.pay_method, self.pay_method),
            "payStatus": self.pay_status,
            "payStatusText": self.PAY_STATUS_TEXT.get(self.pay_status, self.pay_status),
            "subtotalCents": self.subtotal_cents,
            "deliveryFeeCents": self.delivery_fee_cents,
            "discountCents": self.discount_cents,
            "totalCents": self.total_cents,
            "promotionTitle": self.promotion_title,
            "deliveryDetail": self.delivery_detail,
            "distanceKm": self.distance_km,
            "contactName": self.contact_name,
            "contactPhone": self.contact_phone,
            "addressText": self.address_text,
            "lat": self.lat,
            "lng": self.lng,
            "note": self.note,
            "payNote": self.pay_note,
            "payProofUrl": self.pay_proof_url,
            "rejectReason": self.reject_reason,
            "paidAt": self.paid_at.strftime("%Y-%m-%d %H:%M:%S") if self.paid_at else "",
            "acceptedAt": self.accepted_at.strftime("%Y-%m-%d %H:%M:%S") if self.accepted_at else "",
            "readyAt": self.ready_at.strftime("%Y-%m-%d %H:%M:%S") if self.ready_at else "",
            "deliveredAt": self.delivered_at.strftime("%Y-%m-%d %H:%M:%S") if self.delivered_at else "",
            "settledAt": self.settled_at.strftime("%Y-%m-%d %H:%M:%S") if self.settled_at else "",
            "cancelledAt": self.cancelled_at.strftime("%Y-%m-%d %H:%M:%S") if self.cancelled_at else "",
            "platformFeeCents": self.platform_fee_cents,
            "merchantIncomeCents": self.merchant_income_cents,
            "acceptTimeout": self.accept_timeout,
            "deliveryTimeout": self.delivery_timeout,
            "createdAt": self.created_at.strftime("%Y-%m-%d %H:%M:%S") if self.created_at else "",
            "updatedAt": self.updated_at.strftime("%Y-%m-%d %H:%M:%S") if self.updated_at else "",
            "items": [item.to_dict() for item in self.items.all()],
        }


class OrderItem(models.Model):
    """订单菜品快照。"""

    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name="items")
    dish = models.ForeignKey(Dish, on_delete=models.SET_NULL, null=True, blank=True, related_name="order_items")
    dish_name = models.CharField("菜品名快照", max_length=64)
    image_url = models.CharField("图片快照", max_length=512, blank=True, default="")
    unit_price_cents = models.IntegerField("成交单价(分)", default=0)
    quantity = models.IntegerField("数量", default=1)
    subtotal_cents = models.IntegerField("小计(分)", default=0)

    class Meta:
        db_table = "fl_order_item"
        verbose_name = "订单菜品"
        verbose_name_plural = "订单菜品"

    def to_dict(self):
        return {
            "id": self.id,
            "dishId": self.dish_id,
            "dishName": self.dish_name,
            "imageUrl": self.image_url,
            "unitPriceCents": self.unit_price_cents,
            "quantity": self.quantity,
            "subtotalCents": self.subtotal_cents,
        }


class OrderEvent(models.Model):
    """订单状态流转留痕。"""

    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name="events")
    action = models.CharField("动作", max_length=32)
    from_status = models.CharField("变更前状态", max_length=16, blank=True, default="")
    to_status = models.CharField("变更后状态", max_length=16, blank=True, default="")
    actor_role = models.CharField("操作人角色", max_length=16, blank=True, default="")
    actor_name = models.CharField("操作人", max_length=64, blank=True, default="")
    note = models.CharField("备注", max_length=255, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "fl_order_event"
        ordering = ["id"]
        verbose_name = "订单事件"
        verbose_name_plural = "订单事件"

    def to_dict(self):
        return {
            "id": self.id,
            "action": self.action,
            "fromStatus": self.from_status,
            "toStatus": self.to_status,
            "actorRole": self.actor_role,
            "actorName": self.actor_name,
            "note": self.note,
            "createdAt": self.created_at.strftime("%Y-%m-%d %H:%M:%S") if self.created_at else "",
        }


class OrderIssue(models.Model):
    """异常订单记录：超时 / 缺货 / 洒漏 / 骑手异常 / 其他。"""

    TYPE_TIMEOUT = "timeout"
    TYPE_OUT_OF_STOCK = "out_of_stock"
    TYPE_SPILLED = "spilled"
    TYPE_RIDER_ABNORMAL = "rider_abnormal"
    TYPE_OTHER = "other"

    TYPE_TEXT = {
        TYPE_TIMEOUT: "配送超时",
        TYPE_OUT_OF_STOCK: "商家缺货",
        TYPE_SPILLED: "餐品洒漏",
        TYPE_RIDER_ABNORMAL: "骑手异常",
        TYPE_OTHER: "其他异常",
    }

    STATUS_OPEN = "open"
    STATUS_RESOLVED = "resolved"
    STATUS_TEXT = {STATUS_OPEN: "待处理", STATUS_RESOLVED: "已处理"}

    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name="issues")
    issue_type = models.CharField("异常类型", max_length=24)
    description = models.CharField("异常说明", max_length=255, blank=True, default="")
    status = models.CharField("处理状态", max_length=16, default=STATUS_OPEN)
    resolution = models.CharField("处理结果", max_length=255, blank=True, default="")
    reporter_role = models.CharField("提报人角色", max_length=16, blank=True, default="")
    reporter_name = models.CharField("提报人", max_length=64, blank=True, default="")
    resolver_name = models.CharField("处理人", max_length=64, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    resolved_at = models.DateTimeField("处理时间", null=True, blank=True)

    class Meta:
        db_table = "fl_order_issue"
        ordering = ["-created_at"]
        verbose_name = "异常订单"
        verbose_name_plural = "异常订单"

    def to_dict(self):
        return {
            "id": self.id,
            "orderId": self.order_id,
            "orderNo": self.order.order_no if self.order else "",
            "issueType": self.issue_type,
            "issueTypeText": self.TYPE_TEXT.get(self.issue_type, self.issue_type),
            "description": self.description,
            "status": self.status,
            "statusText": self.STATUS_TEXT.get(self.status, self.status),
            "resolution": self.resolution,
            "reporterRole": self.reporter_role,
            "reporterName": self.reporter_name,
            "resolverName": self.resolver_name,
            "createdAt": self.created_at.strftime("%Y-%m-%d %H:%M:%S") if self.created_at else "",
            "resolvedAt": self.resolved_at.strftime("%Y-%m-%d %H:%M:%S") if self.resolved_at else "",
        }


class Refund(models.Model):
    """退款申请：用户/商家取消触发，管理员审核，线下原路退回。"""

    STATUS_PENDING = "pending"
    STATUS_APPROVED = "approved"
    STATUS_REJECTED = "rejected"
    STATUS_TEXT = {
        STATUS_PENDING: "待审核",
        STATUS_APPROVED: "已退款",
        STATUS_REJECTED: "已驳回",
    }

    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name="refunds")
    amount_cents = models.IntegerField("退款金额(分)", default=0)
    reason = models.CharField("退款原因", max_length=255, blank=True, default="")
    status = models.CharField("状态", max_length=16, default=STATUS_PENDING)
    requested_by = models.CharField("申请人", max_length=64, blank=True, default="")
    handled_by = models.CharField("处理人", max_length=64, blank=True, default="")
    handle_note = models.CharField("处理说明", max_length=255, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    handled_at = models.DateTimeField("处理时间", null=True, blank=True)

    class Meta:
        db_table = "fl_refund"
        ordering = ["-created_at"]
        verbose_name = "退款单"
        verbose_name_plural = "退款单"

    def to_dict(self):
        return {
            "id": self.id,
            "orderId": self.order_id,
            "orderNo": self.order.order_no if self.order else "",
            "amountCents": self.amount_cents,
            "reason": self.reason,
            "status": self.status,
            "statusText": self.STATUS_TEXT.get(self.status, self.status),
            "requestedBy": self.requested_by,
            "handledBy": self.handled_by,
            "handleNote": self.handle_note,
            "createdAt": self.created_at.strftime("%Y-%m-%d %H:%M:%S") if self.created_at else "",
            "handledAt": self.handled_at.strftime("%Y-%m-%d %H:%M:%S") if self.handled_at else "",
        }


class RiderLocation(models.Model):
    """骑手配送过程中的位置轨迹点（仅配送中的订单记录）。"""

    rider = models.ForeignKey(Rider, on_delete=models.CASCADE, related_name="locations")
    order = models.ForeignKey(
        Order, on_delete=models.SET_NULL, null=True, blank=True, related_name="rider_locations"
    )
    lat = models.FloatField("纬度")
    lng = models.FloatField("经度")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "fl_rider_location"
        ordering = ["id"]
        verbose_name = "骑手位置"
        verbose_name_plural = "骑手位置"

    def to_dict(self):
        return {
            "id": self.id,
            "riderId": self.rider_id,
            "orderId": self.order_id,
            "lat": self.lat,
            "lng": self.lng,
            "createdAt": self.created_at.strftime("%Y-%m-%d %H:%M:%S") if self.created_at else "",
        }


class DeliveryPrediction(models.Model):
    """订单配送 ETA 预测记录（派单/取餐时写入，送达时回填实际误差，用于误差评估）。"""

    order = models.OneToOneField(Order, on_delete=models.CASCADE, related_name="delivery_prediction")
    predicted_minutes = models.IntegerField("预测时长（分钟）", default=0)
    predicted_deliver_at = models.DateTimeField("预测送达时间")
    actual_minutes = models.IntegerField("实际时长（分钟）", null=True, blank=True)
    actual_delivered_at = models.DateTimeField("实际送达时间", null=True, blank=True)
    error_minutes = models.IntegerField("误差分钟（正=晚到）", null=True, blank=True)
    rider_name = models.CharField("预测时骑手", max_length=32, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "fl_delivery_prediction"
        ordering = ["-updated_at"]
        verbose_name = "配送预测"
        verbose_name_plural = "配送预测"


class Review(models.Model):
    """订单评价：商家评分 + 骑手评分（选填）+ 文字评价 + AI 情感分析结果。"""

    SENTIMENT_TEXT = {"positive": "好评", "neutral": "中评", "negative": "差评"}

    order = models.OneToOneField(Order, on_delete=models.CASCADE, related_name="review")
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="reviews")
    restaurant = models.ForeignKey(Restaurant, on_delete=models.CASCADE, related_name="reviews")
    rider = models.ForeignKey(
        Rider, on_delete=models.SET_NULL, null=True, blank=True, related_name="reviews"
    )
    restaurant_rating = models.IntegerField("商家评分", default=5)
    rider_rating = models.IntegerField("骑手评分", null=True, blank=True)
    content = models.CharField("评价内容", max_length=500, blank=True, default="")
    images = models.JSONField("评价图片", default=list, blank=True)
    anonymous = models.BooleanField("匿名评价", default=False)
    merchant_reply = models.CharField("商家回复", max_length=300, blank=True, default="")
    replied_at = models.DateTimeField("回复时间", null=True, blank=True)
    sentiment = models.CharField("情感倾向", max_length=16, blank=True, default="neutral")
    sentiment_score = models.FloatField("情感得分", default=0)
    aspects = models.JSONField("方面分析", default=list, blank=True)
    keywords = models.JSONField("关键词", default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "fl_review"
        ordering = ["-created_at"]
        verbose_name = "评价"
        verbose_name_plural = "评价"

    def to_dict(self):
        display_name = self.user.real_name or self.user.nickname or self.user.phone
        dishes = []
        if self.order_id:
            for item in self.order.items.all():
                if item.dish_name and item.dish_name not in dishes:
                    dishes.append(item.dish_name)
        return {
            "id": self.id,
            "orderId": self.order_id,
            "restaurantId": self.restaurant_id,
            "restaurantName": self.restaurant.name if self.restaurant else "",
            "userId": self.user_id,
            "userName": "匿名用户" if self.anonymous else display_name,
            "anonymous": bool(self.anonymous),
            "dishes": dishes[:8],
            "riderId": self.rider_id,
            "riderName": self.rider.real_name if self.rider else "",
            "restaurantRating": self.restaurant_rating,
            "riderRating": self.rider_rating,
            "content": self.content,
            "images": self.images or [],
            "sentiment": self.sentiment,
            "sentimentText": self.SENTIMENT_TEXT.get(self.sentiment, self.sentiment),
            "sentimentScore": round(self.sentiment_score or 0, 2),
            "aspects": self.aspects or [],
            "keywords": self.keywords or {},
            "merchantReply": self.merchant_reply or "",
            "repliedAt": self.replied_at.strftime("%Y-%m-%d %H:%M:%S") if self.replied_at else "",
            "createdAt": self.created_at.strftime("%Y-%m-%d %H:%M:%S") if self.created_at else "",
            "updatedAt": self.updated_at.strftime("%Y-%m-%d %H:%M:%S") if self.updated_at else "",
        }


class ShopInterest(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE)
    restaurant = models.ForeignKey(Restaurant, on_delete=models.CASCADE)
    favorite = models.BooleanField(default=False)
    last_view = models.DateTimeField(null=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["user", "restaurant"], name="unique_shop_interest")
        ]


class SupportTurn(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE)
    order = models.ForeignKey(Order, null=True, on_delete=models.SET_NULL)
    question = models.CharField(max_length=500)
    answer = models.TextField()
    source = models.CharField(max_length=64)
    helpful = models.BooleanField(null=True)
    created_at = models.DateTimeField(auto_now_add=True)
    # 每条问答最多对应一张工单，空状态表示尚未转人工。
    ticket = models.CharField(max_length=12, blank=True, db_index=True)
    reply = models.TextField(blank=True)
    replied_at = models.DateTimeField(null=True)
    agent = models.ForeignKey(User, null=True, on_delete=models.SET_NULL, related_name="+")


class SupportConfig(models.Model):
    enabled = models.BooleanField(default=False)
    provider = models.CharField(max_length=32, default="deepseek")
    endpoint = models.CharField(max_length=255, blank=True, default="")
    model = models.CharField(max_length=80, default="deepseek-flash")
    timeout = models.PositiveSmallIntegerField(default=8)
    encrypted_key = models.TextField(blank=True)
    updated_at = models.DateTimeField(auto_now=True)
