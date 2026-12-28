"""公共视图：健康检查、公开配置（收款码与配送费规则）。"""
from datetime import datetime

from django.http import JsonResponse

from .models import PlatformConfig


def health(request):
    return JsonResponse(
        {
            "ok": True,
            "service": "fan-laile",
            "time": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        }
    )


def config(request):
    """公开配置：不含平台抽成等敏感项。"""
    cfg = PlatformConfig.load()
    return JsonResponse(
        {
            "ok": True,
            "config": {
                "servicePhone": cfg.service_phone,
                "payWechatQr": cfg.pay_wechat_qr,
                "payAlipayQr": cfg.pay_alipay_qr,
                "deliveryBaseFeeCents": cfg.delivery_base_fee_cents,
                "deliveryBaseKm": cfg.delivery_base_km,
                "deliveryPerKmCents": cfg.delivery_per_km_cents,
                "deliveryFreeThresholdCents": cfg.delivery_free_threshold_cents,
                "deliveryPeakFeeCents": cfg.delivery_peak_fee_cents,
            },
        }
    )
