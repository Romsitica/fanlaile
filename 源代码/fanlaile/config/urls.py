"""饭来了 · 路由表。

nginx 把 /fanlaile/api/ 原样转发到本服务（不剥前缀），页面与静态资源
由 nginx 直接读 /opt/fanlaile/www/fanlaile/，所以这里只挂 API。
"""
from django.urls import path

from core import (
    accounts,
    ai_delivery,
    ai_forecast,
    ai_recommend,
    analytics,
    catalog,
    common,
    delivery,
    merchant,
    orders,
    reviews,
    support,
    support_config,
    views,
)

urlpatterns = [
    path("fanlaile/api/admin/support/config", support_config.configure),
    path("fanlaile/api/admin/support/config/test", support_config.probe),
    path("fanlaile/api/support", support.chat),
    path("fanlaile/api/support/<int:pk>", support.action),
    path("fanlaile/api/admin/support", support.queue),
    path("fanlaile/api/admin/support/<int:pk>", support.handle),
    path("fanlaile/api/health", views.health),
    path("fanlaile/api/config", views.config),

    # 账户
    path("fanlaile/api/auth/captcha", accounts.captcha),
    path("fanlaile/api/auth/sms/send", accounts.sms_send),
    path("fanlaile/api/auth/sms/verify", accounts.sms_verify),
    path("fanlaile/api/auth/register", accounts.register),
    path("fanlaile/api/auth/login", accounts.login),
    path("fanlaile/api/auth/logout", accounts.logout),
    path("fanlaile/api/auth/me", accounts.me),
    path("fanlaile/api/auth/profile", accounts.update_profile),
    path("fanlaile/api/auth/password/reset", accounts.password_reset),

    # 公共上传
    path("fanlaile/api/upload", common.upload_image),

    # 饭店入驻 / 骑手申请
    path("fanlaile/api/merchant/apply", merchant.apply),
    path("fanlaile/api/merchant/profile", merchant.profile),
    path("fanlaile/api/merchant/profile/update", merchant.update_profile),
    path("fanlaile/api/merchant/payment", merchant.payment_codes),
    path("fanlaile/api/rider/apply", merchant.rider_apply),
    path("fanlaile/api/rider/profile", merchant.rider_profile),

    # 商家：分类 / 菜品 / 优惠
    path("fanlaile/api/merchant/categories", catalog.categories),
    path("fanlaile/api/merchant/categories/<int:category_id>", catalog.category_update),
    path("fanlaile/api/merchant/categories/<int:category_id>/delete", catalog.category_delete),
    path("fanlaile/api/merchant/dishes", catalog.dishes),
    path("fanlaile/api/merchant/dishes/<int:dish_id>", catalog.dish_update),
    path("fanlaile/api/merchant/dishes/<int:dish_id>/status", catalog.dish_status),
    path("fanlaile/api/merchant/dishes/<int:dish_id>/stock", catalog.dish_stock),
    path("fanlaile/api/merchant/dishes/<int:dish_id>/delete", catalog.dish_delete),
    path("fanlaile/api/merchant/promotions", catalog.promotions),
    path("fanlaile/api/merchant/promotions/<int:promotion_id>", catalog.promotion_update),
    path("fanlaile/api/merchant/promotions/<int:promotion_id>/status", catalog.promotion_status),
    path("fanlaile/api/merchant/promotions/<int:promotion_id>/delete", catalog.promotion_delete),

    # 食客浏览：店铺与菜单（公开）
    path("fanlaile/api/shops", catalog.shop_list),
    path("fanlaile/api/shops/<int:shop_id>", catalog.shop_detail),
    path("fanlaile/api/shops/<int:shop_id>/interest", ai_recommend.interest),
    path("fanlaile/api/shops/<int:shop_id>/recommend", ai_recommend.shop_recommend),

    # 订单与收款
    path("fanlaile/api/orders/quote", orders.quote),
    path("fanlaile/api/orders/stats", analytics.order_stats),
    path("fanlaile/api/orders", orders.orders),
    path("fanlaile/api/orders/<int:order_id>", orders.order_detail),
    path("fanlaile/api/orders/<int:order_id>/cancel", orders.cancel),
    path("fanlaile/api/orders/<int:order_id>/pay-proof", orders.pay_proof),
    path("fanlaile/api/orders/<int:order_id>/refund", orders.request_refund),
    path("fanlaile/api/orders/<int:order_id>/issue", orders.report_issue),
    path("fanlaile/api/merchant/orders/<int:order_id>/status", orders.merchant_status),
    path("fanlaile/api/admin/orders", orders.admin_orders),
    path("fanlaile/api/admin/orders/<int:order_id>/confirm-payment", orders.confirm_payment),
    path("fanlaile/api/admin/orders/<int:order_id>/status", orders.admin_status),
    path("fanlaile/api/admin/refunds", orders.admin_refunds),
    path("fanlaile/api/admin/refunds/<int:refund_id>", orders.admin_refund_handle),
    path("fanlaile/api/admin/issues", orders.admin_issues),
    path("fanlaile/api/admin/issues/<int:issue_id>/resolve", orders.admin_issue_resolve),

    # 骑手配送（管理员指派 + 骑手取餐/送达/位置）
    path("fanlaile/api/admin/orders/<int:order_id>/assign-rider", delivery.admin_assign_rider),
    path("fanlaile/api/admin/delivery/advice", ai_delivery.delivery_advice),
    path("fanlaile/api/admin/delivery/evaluation", ai_delivery.delivery_evaluation),
    path("fanlaile/api/admin/orders/alerts", ai_delivery.order_alerts),
    path("fanlaile/api/admin/orders/<int:order_id>/reassign", ai_delivery.admin_reassign),
    path("fanlaile/api/rider/availability", delivery.rider_availability),
    path("fanlaile/api/rider/orders", delivery.rider_orders),
    path("fanlaile/api/rider/route", ai_delivery.rider_route),
    path("fanlaile/api/rider/orders/<int:order_id>/pickup", delivery.rider_pickup),
    path("fanlaile/api/rider/orders/<int:order_id>/delivered", delivery.rider_delivered),
    path("fanlaile/api/rider/location", delivery.rider_location),

    # 订单配送地图（商家/顾客/骑手实时位置、轨迹、路网折线与 ETA）
    path("fanlaile/api/orders/<int:order_id>/map", ai_delivery.order_map),

    # 评价与 AI 情感分析
    path("fanlaile/api/orders/<int:order_id>/review", reviews.submit_review),
    path("fanlaile/api/orders/<int:order_id>/review/delete", reviews.delete_review),
    path("fanlaile/api/merchant/reviews", reviews.merchant_reviews),
    path("fanlaile/api/merchant/reviews/<int:review_id>/reply", reviews.reply_review),
    path("fanlaile/api/shops/<int:shop_id>/reputation", reviews.shop_reputation),
    path("fanlaile/api/shops/<int:shop_id>/reviews", reviews.shop_reviews),

    # 统计报表（管理端 / 商家端 / 食客端）
    path("fanlaile/api/admin/stats", analytics.admin_stats),
    path("fanlaile/api/merchant/stats", analytics.merchant_stats),

    # AI：销量预测与备货建议
    path("fanlaile/api/merchant/forecast", ai_forecast.merchant_forecast),

    # 管理员
    path("fanlaile/api/admin/users", merchant.admin_users),
    path("fanlaile/api/admin/users/<int:user_id>/status", merchant.admin_user_status),
    path("fanlaile/api/admin/merchants", merchant.admin_merchants),
    path("fanlaile/api/admin/merchants/<int:restaurant_id>/review", merchant.admin_merchant_review),
    path("fanlaile/api/admin/riders", merchant.admin_riders),
    path("fanlaile/api/admin/riders/<int:rider_id>/review", merchant.admin_rider_review),
    path("fanlaile/api/admin/settings", merchant.admin_settings),
]
