"""以最后七个完整日为留出集。只读，不写入演示记录。"""
from collections import Counter, defaultdict
from datetime import datetime, timedelta
from random import Random
from types import SimpleNamespace

from django.core.management.base import BaseCommand

from core.ai_forecast import backtest, errors
from core.ai_recommend import REVENUE_STATUSES, diversify, meal, shop_score
from core.models import OrderItem, Restaurant


def simulation():
    rng = Random(91)
    end = datetime(2026, 6, 1)
    shops = {i: SimpleNamespace(id=i, category=i % 4, mean_price=None,
                                created_at=end-timedelta(days=90)) for i in range(12)}
    rows = []
    for n in range(35, 0, -1):
        day = end - timedelta(days=n)
        for u in range(120):
            if rng.random() > (.85 if day.weekday() >= 5 else .48):
                continue
            shop = u % 4 + 4*rng.randrange(3) if rng.random() < .7 else rng.randrange(12)
            rows.append((day.replace(hour=rng.choice([12, 18])), u, shop, shop, 1, len(rows)))
    return end, shops, rows


def database():
    end = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)
    shops = {s.id: s for s in Restaurant.objects.filter(status="approved")}
    rows = OrderItem.objects.filter(
        order__created_at__gte=end-timedelta(days=35), order__created_at__lt=end,
        order__status__in=REVENUE_STATUSES, order__restaurant_id__in=shops
    ).order_by("order__created_at", "order_id").values_list(
        "order__created_at", "order__user_id", "order__restaurant_id", "dish_id", "quantity", "order_id"
    )
    return end, shops, rows


class Command(BaseCommand):
    help = "比较商家推荐与销量排序、分餐段预测与七日均值"

    def add_arguments(self, parser):
        parser.add_argument("--demo", action="store_true")

    def handle(self, *args, **options):
        demo = options["demo"]
        end, shops, rows = simulation() if demo else database()
        cutoff = end - timedelta(days=7)
        days = [(end - timedelta(days=n)).date() for n in range(35, 0, -1)]
        self.stdout.write(f"{'模拟数据' if demo else '本库订单'} | 留出期 {cutoff.date()} 至 {days[-1]}")
        visits, tastes, periods = [defaultdict(Counter) for _ in range(3)]
        sales = Counter()
        targets, seen = {}, set()
        histories = defaultdict(lambda: [[0]*4 for _ in days])
        candidates = [s for s in shops.values() if s.created_at < cutoff]
        for when, user, sid, dish, qty, order in rows:
            if dish is not None:
                histories[dish][(when.date()-days[0]).days][meal(when.hour)] += qty
            if when >= cutoff:
                targets.setdefault(user, (sid, when))
            else:
                sales[sid] += qty
                if order not in seen:
                    seen.add(order)
                    visits[user][sid] += 1
                    tastes[user][shops[sid].category] += 1
                    periods[user, meal(when.hour)][sid] += 1
        k = min(3, len(candidates))
        if k and targets:
            for label in ["销量", "个性化原始", "个性化多样化"]:
                hits, diversity, covered = 0, 0, set()
                for user, (target, when) in targets.items():
                    def key(s):
                        if label == "销量":
                            return -sales[s.id], s.id
                        score, _ = shop_score(s, sales[s.id], visits[user], tastes[user],
                                              periods[user, meal(when.hour)], 0, cutoff)
                        return -score, s.id
                    ranked = sorted(candidates, key=key)
                    if label == "个性化多样化":
                        diversify(ranked)
                    top = ranked[:k]
                    hits += target in {s.id for s in top}
                    diversity += len({s.category for s in top}) / k
                    covered.update(s.id for s in top)
                count = len(targets)
                self.stdout.write(f"{label} Top{k} | {count}人 命中 {hits/count:.2%} "
                                  f"覆盖 {len(covered)/len(candidates):.2%} 品类多样性 {diversity/count:.2%}")
        else:
            self.stdout.write("缺少候选商家或留出订单，跳过推荐评估")
        results = [r for h in histories.values() if (r := backtest(h, days))]
        if results:
            actual = [v for r in results for v in r["actual"]]
            for label, values in [("星期加权", [v for r in results for v in r["predicted"]]),
                                  ("七日均值", [r["mean"] for r in results for _ in range(7)])]:
                metrics = errors(actual, values)
                pct = "无非零样本" if metrics["mape"] is None else str(metrics["mape"]) + "%"
                self.stdout.write(f"{label} | {len(results)}道菜 MAE {metrics['mae']} 份 MAPE {pct}")
        else:
            self.stdout.write("训练期没有菜品成交记录，跳过预测评估")

