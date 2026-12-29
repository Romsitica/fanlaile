"""客服问答、本人会话与管理员工单。"""
import re
from datetime import datetime, timedelta

from django.db.models import Sum, Count, Q

from . import support_ai
from .support_config import IDENTITY
from .ai_delivery import enrich_rider_orders
from .ai_forecast import forecast_for, REVENUE_STATUSES
from .auth import api, body, need_str, ok, ApiError, to_int
from .catalog import _shop_of
from .delivery import _rider_of
from .models import Order, PlatformConfig, Refund, SupportTurn
from .orders import check_refund
from .support_kb import BY_ID, boundary, retrieve


def scoped(user):
    orders = Order.objects.select_related("restaurant").order_by("-created_at", "-id")
    if user.role == "customer":
        return orders.filter(user=user)
    if user.role == "merchant":
        return orders.filter(restaurant__owner=user, restaurant__status="approved")
    if user.role == "rider":
        return orders.filter(rider__user=user, rider__status="approved")
    raise ApiError("请使用客服工作台", 403)


def label(o):
    return f"{o.restaurant.name} · {o.order_no} · {Order.STATUS_TEXT.get(o.status, o.status)}"


def respond(request, key, o):
    text = BY_ID[key][4]
    if key == "fee":
        c = PlatformConfig.load()
        text = (f"{c.delivery_base_km:g} 公里内起步 ¥{c.delivery_base_fee_cents/100:.2f}，"
                f"超出后每公里 ¥{c.delivery_per_km_cents/100:.2f}，不足一公里按一公里计。"
                f"11:30–13:30、17:30–19:30 高峰加收 ¥{c.delivery_peak_fee_cents/100:.2f}。")
        if c.delivery_free_threshold_cents:
            text += f"满 ¥{c.delivery_free_threshold_cents/100:.2f} 免配送费。"
        if o:
            text += f"\n本单配送费 ¥{o.delivery_fee_cents/100:.2f}。{o.delivery_detail}"
    elif key == "promo" and o:
        text += f"\n本单优惠 ¥{o.discount_cents/100:.2f}。{o.promotion_title}"
    elif key == "refund" and o:
        refund = o.refunds.order_by("-id").first()
        if refund:
            return "最近一次退款申请：" + Refund.STATUS_TEXT[refund.status] + "。如有疑问可转人工核查。"
        try:
            check_refund(o)
        except ApiError as exc:
            return exc.message
        text = "当前可提交退款申请。"+text
    elif key == "status":
        if not o:
            return "暂时没有可查询的订单。"
        text = f"下单于 {o.created_at:%m-%d %H:%M}，当前为「{Order.STATUS_TEXT[o.status]}」。"
        if o.status == "delivering":
            text += "骑手正在配送，暂时无法确认准确到达时间。"
        if request.user_obj.role == "customer":
            text += f"\n订单金额 ¥{o.total_cents/100:.2f}，{Order.PAY_STATUS_TEXT[o.pay_status]}。"
    elif key == "sales":
        orders = _shop_of(request).orders.filter(created_at__date=datetime.now().date())
        total = orders.filter(status__in=REVENUE_STATUSES).aggregate(s=Sum("total_cents"))["s"] or 0
        text = f"今天共下单 {orders.count()} 笔，已结算和已评价订单销售额合计 ¥{total/100:.2f}。"
    elif key == "stock":
        fc = forecast_for(_shop_of(request))
        text = fc["summary"]["text"]
        for d in fc["dishes"][:4]:
            text += f"\n{d['name']}：明日预计 {d['predictedDaily'][0]['qty']} 份，七天建议补货 {d['suggestedPrep']} 份。"
    elif key == "tasks":
        rider = _rider_of(request)
        rows = enrich_rider_orders(rider, list(scoped(request.user_obj).filter(status__in=["ready","delivering"])))
        text = f"当前有 {len(rows)} 笔待取餐或配送中任务。"
        for row in rows[:5]:
            text += f"\n{row['orderNo']} · {row['statusText']} · {row.get('etaText','')}"
    return text


def serialize(t):
    return dict(id=t.id, question=t.question, answer=t.answer, source=t.source.replace("DeepSeek · ", "智能 · "),
                order=t.order.order_no if t.order else "", role=t.user.role,
                helpful=t.helpful, ticket=t.ticket, reply=t.reply, time=t.created_at.strftime("%m-%d %H:%M"))


def answer(request, orders, q, data):
    user = request.user_obj
    compact = re.sub(r"[\s，。？！,.!?]+", "", q.lower())
    if not q.startswith("转人工：") and re.search(
        r"你(?:到底|究竟|本人|自己|真实)?(?:是(?:什么|谁|哪|啥|人|机器|ai|饭小助)|叫|的?(?:名字|身份|全名|底层|模型)|用的什么模型)"
        r"|怎么称呼你|自我介绍|介绍(?:下|一下)?你自己|什么模型|哪个模型|大模型|deepseek|chatgpt|openai|gpt|claude|gemini|qwen|通义|千问|kimi|moonshot|智谱|glm|文心|豆包|whoareyou|yourname",
        compact,
    ):
        return "客服介绍", IDENTITY, None, False
    guard = boundary(q)
    if guard == "deny" and not q.startswith("转人工："):
        return "权限说明", "只能查询本人有权查看的订单，不能代为退款、修改订单或披露隐私。", None, False
    o = None
    if data.get("orderId"):
        o = orders.filter(pk=to_int(data["orderId"], "orderId", minimum=1, maximum=2**63-1)).first()
        if not o:
            raise ApiError("找不到可访问的订单", 404)
    number = re.search(r"(FL\d{8,32}|DEMO[\d-]+)", q, re.I)
    if number:
        o = orders.filter(order_no__iexact=number[0]).first()
        if not o:
            raise ApiError("找不到可访问的订单", 404)
    if guard == "human" or q.startswith("转人工："):
        return "人工服务", "已提交人工工单，平台人员回复后会显示在这里。", o, True
    hits = retrieve(user.role, q)
    ai = support_ai.classify(user.role, q, hits) if not number else None
    key = ai or (hits[0] if hits else "status" if number else None)
    if not key or key == "unknown":
        return "待确认", "我还不能可靠回答这个问题。请补充具体情况，或点下方「转人工」提交工单。", o, False
    if key == "status" and not o:
        o = orders.exclude(status__in=["settled","reviewed","cancelled"]).first() or orders.first()
    if key == "refund" and not o and re.search("这单|进度|到账|退到哪|我的退款", q):
        o = orders.filter(refunds__isnull=False).first() if "这单" not in q else orders.first()
        if not o:
            return "退款查询", "未查到对应记录。可在下方选择具体订单后再问。", None, False
    source = ("智能 · " if ai else "本地 · ") + BY_ID[key][2]
    return source, respond(request, key, o), o, False


@api(methods=("GET", "POST"), auth=True)
def chat(request):
    user = request.user_obj
    orders = scoped(user)
    turns = SupportTurn.objects.filter(user=user)
    if request.method == "GET":
        history = turns.select_related("user","order").order_by("-id")[:50]
        return ok(ai=support_ai.enabled(), messages=[serialize(t) for t in reversed(list(history))],
                  orders=[dict(id=o.id, label=label(o)) for o in orders[:25]])
    data = body(request)
    q = need_str(data, "question", 500)
    if turns.filter(created_at__gte=datetime.now()-timedelta(minutes=1)).count() >= 20:
        raise ApiError("消息过于频繁，请稍后再试", 429)
    source, text, order, human = answer(request, orders, q, data)
    t = SupportTurn.objects.create(user=user, order=order, question=q, answer=text, source=source,
                                   ticket="open" if human else "")
    return ok(message=serialize(t))


@api(methods=("POST",), auth=True)
def action(request, pk):
    qs = SupportTurn.objects.filter(user=request.user_obj, pk=pk)
    act = need_str(body(request), "action")
    if act == "handoff":
        qs.filter(ticket="").update(ticket="open")
    elif act in ("good", "bad"):
        qs.update(helpful=act=="good")
    else:
        raise ApiError("不支持的操作")
    t = qs.first()
    if not t:
        raise ApiError("消息不存在", 404)
    return ok(message=serialize(t))


@api(methods=("GET",), auth=True, roles=("admin",))
def queue(request):
    qs = SupportTurn.objects.all()
    stats = qs.aggregate(total=Count("id"), good=Count("id", filter=Q(helpful=True)),
                         rated=Count("id", filter=Q(helpful__isnull=False)))
    tickets = qs.exclude(ticket="").select_related("user","order")
    active = tickets.exclude(ticket="resolved").order_by("id")
    done = tickets.filter(ticket="resolved").order_by("-replied_at")[:30]
    return ok(stats=stats, tickets=[serialize(t) for t in [*active, *done]])


@api(methods=("POST",), auth=True, roles=("admin",))
def handle(request, pk):
    data = body(request)
    act = need_str(data, "action")
    qs = SupportTurn.objects.filter(pk=pk)
    if act == "claim":
        changed = qs.filter(ticket="open").update(ticket="working", agent=request.user_obj)
    elif act == "reply":
        changed = qs.filter(Q(ticket="open") | Q(ticket="working",agent=request.user_obj)).update(
            ticket="resolved", reply=need_str(data,"reply",1000), agent=request.user_obj,
            replied_at=datetime.now())
    else:
        raise ApiError("不支持的操作")
    if not changed:
        raise ApiError("工单已处理或已被其他人接手，请刷新", 409)
    return ok()

