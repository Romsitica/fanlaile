"""评价情感分析与方面挖掘（本地规则引擎，真实评价数据驱动，无需外部 Key）。

实现要点：
  1. 中文情感词典命中（正向/负向词带权重），同一位置只取最长词避免重复计分
  2. 否定词翻转（如「不好吃」「不新鲜」）与程度副词加权（如「非常香」「太咸」）
  3. 按标点切分短句，逐句判定命中的方面（口味 / 分量 / 价格 / 包装 / 配送 / 服务）
  4. 汇总为店铺口碑摘要：好评率、均分、方面得分、关键词、待改进项
"""
import re
from collections import Counter

POSITIVE = {
    "好吃": 1.2, "美味": 1.2, "香": 0.9, "新鲜": 1.0, "嫩": 0.8, "酥脆": 0.9, "入味": 0.9,
    "干净": 0.8, "卫生": 0.8, "准时": 0.8, "快": 0.5, "热情": 0.8, "礼貌": 0.8, "贴心": 0.8,
    "实惠": 0.8, "划算": 0.8, "便宜": 0.5, "性价比高": 0.9, "满意": 0.9, "推荐": 0.9,
    "赞": 0.8, "不错": 0.8, "棒": 0.9, "好吃极了": 1.4, "分量足": 0.9, "包装好": 0.8,
    "足": 0.6, "量足": 0.9, "很多": 0.5, "很快": 0.7,
}

NEGATIVE = {
    "难吃": -1.3, "咸": -0.6, "油": -0.5, "油腻": -0.8, "凉": -0.7, "冷": -0.6, "慢": -0.6,
    "超时": -0.9, "洒": -1.0, "洒了": -1.0, "漏": -0.9, "缺": -0.8, "少": -0.5, "贵": -0.6,
    "坑": -0.9, "差": -1.0, "失望": -1.1, "不新鲜": -1.2, "变质": -1.3, "酸": -0.4,
    "不干净": -1.0, "态度差": -1.1, "臭": -0.8, "糊": -0.7, "硬": -0.5, "不好": -0.8,
    "不行": -0.8, "糟糕": -1.2, "异物": -1.5, "吃过期": -1.5, "拉肚子": -1.5,
}

DEGREE = (
    ("非常", 1.6), ("特别", 1.6), ("超级", 1.6), ("超", 1.4), ("很", 1.35), ("太", 1.35),
    ("比较", 1.1), ("有点", 0.7), ("稍微", 0.7), ("略", 0.7),
)

NEGATIONS = ("不", "没", "别", "无", "未")

ASPECT_WORDS = {
    "口味": ("味道", "好吃", "难吃", "咸", "淡", "辣", "香", "新鲜", "腥", "糊", "油", "腻", "甜", "酸", "口感", "入味", "嫩"),
    "分量": ("分量", "份量", "量少", "量足", "不够", "很少", "很多", "太少", "挺多", "足", "多", "少"),
    "价格": ("贵", "便宜", "实惠", "划算", "性价比", "价格", "不值"),
    "包装": ("包装", "洒", "漏", "密封", "盒子", "袋子", "汤"),
    "配送": ("准时", "快", "慢", "超时", "送到", "配送", "骑手", "到达", "迟到", "速度"),
    "服务": ("态度", "热情", "礼貌", "服务", "贴心", "联系", "商家"),
}

CLAUSE_SPLIT = re.compile(r"[，。！？；、,.!?;\n\r]+")

_WORDS = sorted(
    [(w, v) for w, v in POSITIVE.items()] + [(w, v) for w, v in NEGATIVE.items()],
    key=lambda item: len(item[0]),
    reverse=True,
)


def label_of(score):
    if score > 0.15:
        return "positive"
    if score < -0.15:
        return "negative"
    return "neutral"


def score_clause(clause):
    """对单个短句打分，返回 (得分, 正向词列表, 负向词列表)。"""
    text = (clause or "").strip()
    if not text:
        return 0.0, [], []
    hits = []
    occupied_until = -1
    for word, weight in _WORDS:
        start = 0
        while True:
            idx = text.find(word, start)
            if idx == -1:
                break
            hits.append((idx, word, weight))
            start = idx + len(word)
    hits.sort(key=lambda item: item[0])
    total = 0.0
    pos_words, neg_words = [], []
    for idx, word, weight in hits:
        if idx < occupied_until:
            continue
        occupied_until = idx + len(word)
        prefix = text[max(0, idx - 4):idx]
        value = weight
        negated = any(neg in prefix for neg in NEGATIONS) and not word.startswith(NEGATIONS)
        if negated:
            value = -value * 0.9
        for deg, factor in DEGREE:
            if deg in prefix:
                value *= factor
                break
        total += value
        if value > 0:
            pos_words.append(word)
        else:
            neg_words.append(word)
    return total, pos_words, neg_words


def analyze_text(content):
    """分析一段评价文字，返回情感倾向、得分、方面得分与关键词。"""
    text = (content or "").strip()
    if not text:
        return {
            "sentiment": "neutral",
            "score": 0.0,
            "aspects": [],
            "keywords": {"positive": [], "negative": []},
        }
    clauses = [c for c in CLAUSE_SPLIT.split(text) if c.strip()]
    raw_total = 0.0
    pos_words, neg_words = [], []
    aspect_hits = {}
    for clause in clauses:
        score, pos, neg = score_clause(clause)
        raw_total += score
        pos_words.extend(pos)
        neg_words.extend(neg)
        for name, words in ASPECT_WORDS.items():
            if any(word in clause for word in words):
                aspect_hits.setdefault(name, []).append(score)

    normalized = raw_total / (abs(raw_total) + 2.0) if raw_total else 0.0
    aspects = []
    for name, scores in aspect_hits.items():
        avg = sum(scores) / len(scores)
        aspects.append(
            {
                "name": name,
                "mentions": len(scores),
                "score": round(avg, 2),
                "label": label_of(avg),
            }
        )
    aspects.sort(key=lambda item: (-item["mentions"], -abs(item["score"])))
    return {
        "sentiment": label_of(normalized),
        "score": round(normalized, 3),
        "aspects": aspects,
        "keywords": {
            "positive": [w for w, _ in Counter(pos_words).most_common(8)],
            "negative": [w for w, _ in Counter(neg_words).most_common(8)],
        },
    }


def _aspect_label_text(label):
    return {"positive": "好评", "neutral": "中评", "negative": "差评"}.get(label, label)


def build_reputation(restaurant):
    """实时聚合店铺全部评价，生成口碑摘要与改进建议。"""
    reviews = list(restaurant.reviews.select_related("rider").all())
    total = len(reviews)
    base = {
        "reviewCount": total,
        "positiveCount": 0,
        "negativeCount": 0,
        "neutralCount": 0,
        "positiveRate": 0.0,
        "avgDishRating": 0.0,
        "avgRiderRating": 0.0,
        "distribution": [
            {"stars": stars, "count": 0, "percent": 0.0} for stars in (5, 4, 3, 2, 1)
        ],
        "aspects": [],
        "keywords": {"positive": [], "negative": []},
        "improvement": "",
        "summary": "暂无评价数据",
    }
    if not total:
        return base

    positive = sum(1 for r in reviews if r.sentiment == "positive")
    negative = sum(1 for r in reviews if r.sentiment == "negative")
    neutral = total - positive - negative
    positive_rate = round(positive / total * 100, 1)
    avg_dish = round(sum(r.restaurant_rating for r in reviews) / total, 2)
    rider_ratings = [r.rider_rating for r in reviews if r.rider_rating]
    avg_rider = round(sum(rider_ratings) / len(rider_ratings), 2) if rider_ratings else 0.0

    aspect_acc = {}
    pos_kw, neg_kw = Counter(), Counter()
    for review in reviews:
        for item in review.aspects or []:
            name = item.get("name")
            if not name:
                continue
            acc = aspect_acc.setdefault(name, {"total": 0.0, "count": 0, "pos": 0, "neg": 0})
            acc["total"] += item.get("score", 0)
            acc["count"] += 1
            if item.get("label") == "positive":
                acc["pos"] += 1
            elif item.get("label") == "negative":
                acc["neg"] += 1
        words = review.keywords or {}
        for word in words.get("positive", []):
            pos_kw[word] += 1
        for word in words.get("negative", []):
            neg_kw[word] += 1

    aspects = []
    for name, acc in aspect_acc.items():
        avg = acc["total"] / acc["count"] if acc["count"] else 0.0
        label = label_of(avg)
        aspects.append(
            {
                "name": name,
                "mentions": acc["count"],
                "score": round(avg, 2),
                "label": label,
                "labelText": _aspect_label_text(label),
                "positive": acc["pos"],
                "negative": acc["neg"],
            }
        )
    aspects.sort(key=lambda item: (-item["mentions"], -abs(item["score"])))

    worst = None
    for item in aspects:
        if item["negative"] > 0 or item["score"] < 0:
            if worst is None or item["score"] < worst["score"]:
                worst = item
    improvement = (
        f"「{worst['name']}」负向评价较多（{worst['negative']} 条），建议优先改进"
        if worst
        else ""
    )

    if positive_rate >= 80:
        summary = f"共 {total} 条评价，好评率 {positive_rate}%，整体口碑很好，值得推荐"
    elif positive_rate >= 60:
        summary = f"共 {total} 条评价，好评率 {positive_rate}%，整体口碑良好，个别方面可提升"
    else:
        summary = f"共 {total} 条评价，好评率 {positive_rate}%，口碑有待提升，建议重点改进差评集中项"

    distribution = []
    for stars in (5, 4, 3, 2, 1):
        count = sum(1 for r in reviews if r.restaurant_rating == stars)
        distribution.append(
            {"stars": stars, "count": count, "percent": round(count / total * 100, 1)}
        )

    return {
        "reviewCount": total,
        "positiveCount": positive,
        "positiveRate": positive_rate,
        "negativeCount": negative,
        "neutralCount": neutral,
        "avgDishRating": avg_dish,
        "avgRiderRating": avg_rider,
        "distribution": distribution,
        "aspects": aspects,
        "keywords": {
            "positive": [w for w, _ in pos_kw.most_common(8)],
            "negative": [w for w, _ in neg_kw.most_common(8)],
        },
        "improvement": improvement,
        "summary": summary,
    }
