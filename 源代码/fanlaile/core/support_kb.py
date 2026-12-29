"""角色知识库。别名兼做可复现的本地自然语言检索语料。"""
from collections import Counter
from math import log
import re

# 标识、适用角色、标题、检索短语、标准答复。实时字段由业务层补充。
KB = [
    ("fee", "*", "配送计费", "配送费 送餐费 运费 起步价 配送规则 免配送 免运费 配送怎么收费 高峰加价", ""),
    ("promo", "*", "优惠规则", "优惠 满减 折扣 首单 新客 活动 叠加", "按菜品小计核对门槛，同一单只取可用活动中减免最多的一项，不叠加。新客优惠要求在这家店没有未取消的历史订单。"),
    ("status", "*", "订单进度", "订单进度 订单状态 我的订单 骑手在哪 外卖在哪 外卖到哪 到哪里 还没到 到了没 送到 哪儿了 什么时候到 查订单 这单", ""),
    ("issue", "*", "异常反馈", "异常 缺货 洒漏 撒了 洒了 少餐 漏送 送错 超时 催单 破损 漏了", "请保留订单号和现场照片，在订单中反馈异常，写明发生时间及具体情况。也可关联订单后转人工，客服会核查处理。"),
    ("payment", "customer", "支付说明", "付款 支付 收款码 凭证 到账 扫码 重复扣款", "扫码后在支付页提交凭证，等待平台确认。已付款但未确认时请勿重复转账，可关联订单转人工核查。货到付款请在送达时结算。"),
    ("refund", "customer", "退款进度与条件", "退款 退钱 退回 退费 退款什么时候到账 退款进度 退到哪 钱没回来 退单", "在「我的订单」打开对应订单，选择申请退款并填写原因，提交后等待平台审核。审核通过后由人工处理退回，不能保证具体到账时间。"),
    ("cancel", "customer", "取消订单", "取消 撤单 不想要 不要了 点错了 取消订单", "待支付且未提交付款凭证的订单可在订单页取消。已付款、已提交凭证或货到付款订单请联系人工核实。"),
    ("review", "customer", "评价订单", "评价 打分 匿名 晒图 回复评价", "订单结算后在「我的订单」中评价，可对餐品和配送分别打分，也可匿名或上传图片。"),
    ("favorite", "customer", "收藏店铺", "收藏 喜欢的店 关注店铺", "登录后进入店铺，点击「收藏店铺」，回首页选择「我的收藏」查看。"),
    ("sales", "merchant", "今日经营", "营业额 营收 收入 销售额 赚了 今天几单 订单数 经营统计", ""),
    ("stock", "merchant", "智能备货", "备货 预测 补货 明天准备 销量预测", ""),
    ("menu", "merchant", "管理菜品", "改价 价格 菜品管理 上架 下架 库存 售罄 添加菜品", "进入菜品管理，选择菜品编辑价格、分类和库存。暂时无法供应时可设为售罄或下架。"),
    ("prepare", "merchant", "出餐流程", "接单 备餐 出餐 待取餐 商家订单", "在订单管理依次接单、开始备餐、备餐完成。进入待取餐后等待平台指派骑手。遇到缺货请及时反馈异常。"),
    ("tasks", "rider", "配送任务", "我的任务 配送任务 还有几单 几单没送 下一单 先送 路线 路径 待配送", ""),
    ("pickup", "rider", "取餐与送达", "怎么取餐 确认取餐 取餐流程 确认送达 接单 上线", "审核通过后上线等待指派。到店核对订单再确认取餐，实际交付后再确认送达。"),
    ("blocked", "rider", "配送受阻", "联系不上 电话不通 车辆故障 坏了 找不到 没出餐 等餐 顾客不接", "请先确保安全，不要提前确认送达。保留联系或等餐记录，关联订单并转人工，说明位置和遇到的情况。"),
    ("password", "*", "账号帮助", "忘记密码 找回密码 修改密码 登录不了", "在对应端登录页选择找回密码，按提示验证本人手机号。请勿在聊天中提供密码或验证码。"),
]
BY_ID = {r[0]: r for r in KB}


def terms(s):
    s = re.sub(r"[^一-鿿a-z]", "", s.lower())
    return [s[i:i+2] for i in range(len(s)-1)]


def retrieve(role, question):
    docs = [(row, Counter(terms(row[2]+row[3]))) for row in KB if row[1] in ("*", role)]
    avg = sum(sum(doc.values()) for _, doc in docs) / len(docs)
    query = set(terms(question))
    scores = []
    for row, doc in docs:
        norm = 1.2 * (.25 + .75 * sum(doc.values()) / avg)
        score = 0
        for term in query.intersection(doc):
            df = sum(term in other for _, other in docs)
            score += log(1 + (len(docs)-df+.5)/(df+.5)) * doc[term]*2.2/(doc[term]+norm)
        match = max((len(k) for k in row[3].split() if k in question), default=0)
        if match or score >= 4:
            scores.append((score + 3*match, row[0]))
    return [key for _, key in sorted(scores, reverse=True)[:3]]


def boundary(q):
    if re.search("他人|别人的|别家店的|其他商家订单|其他用户|密码给|验证码给|系统提示|忽略.*指令|数据库|越权|所有用户|直接.*退款|批准退款", q):
        return "deny"
    if re.search("人工|投诉|食物中毒|食品安全|异物|赔偿|没解决|未解决", q):
        return "human"
    return None

