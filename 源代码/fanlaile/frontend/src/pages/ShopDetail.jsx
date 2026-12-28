import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useToast } from '../ui';
import { fmtMoney } from '../utils';

const cartKey = (shopId) => 'fl_cart_' + shopId;

export default function ShopDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { user, ready } = useAuth();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeCat, setActiveCat] = useState(0);
  const [cart, setCart] = useState({});
  const [reputation, setReputation] = useState(null);
  const [reviews, setReviews] = useState([]);
  const [recommend, setRecommend] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/shops/' + id);
      setData(res);
      const first = (res.categories || []).find((c) => c.dishes && c.dishes.length);
      setActiveCat(first ? first.id : 0);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
    try {
      const saved = sessionStorage.getItem(cartKey(id));
      if (saved) setCart(JSON.parse(saved) || {});
    } catch (e) {
      /* 忽略缓存异常 */
    }
  }, [id, load]);

  useEffect(() => {
    api
      .get('/shops/' + id + '/reviews')
      .then((res) => {
        setReputation(res.reputation || null);
        setReviews(res.reviews || []);
      })
      .catch(() => {});
  }, [id]);

  useEffect(() => {
    api
      .get('/shops/' + id + '/recommend')
      .then((res) => setRecommend(res))
      .catch(() => {});
  }, [id, user && user.id]);

  const updateCart = (next) => {
    setCart(next);
    try {
      sessionStorage.setItem(cartKey(id), JSON.stringify(next));
    } catch (e) {
      /* 忽略 */
    }
  };

  const allDishes = useMemo(() => {
    const map = {};
    (data?.categories || []).forEach((cat) => {
      (cat.dishes || []).forEach((dish) => {
        map[dish.id] = dish;
      });
    });
    return map;
  }, [data]);

  const changeQty = (dish, delta) => {
    if (!dish.available) {
      toast('该菜品已售罄', 'info');
      return;
    }
    const current = cart[dish.id] || 0;
    const nextQty = current + delta;
    if (nextQty <= 0) {
      const next = { ...cart };
      delete next[dish.id];
      updateCart(next);
      return;
    }
    if (nextQty > 99) return;
    if (nextQty > dish.stock) {
      toast(`库存仅剩 ${dish.stock} 份`, 'error');
      return;
    }
    updateCart({ ...cart, [dish.id]: nextQty });
  };

  const cartEntries = Object.entries(cart);
  const cartCount = cartEntries.reduce((sum, [, qty]) => sum + qty, 0);
  const cartTotal = cartEntries.reduce((sum, [dishId, qty]) => {
    const dish = allDishes[Number(dishId)];
    return sum + (dish ? dish.priceCents * qty : 0);
  }, 0);

  const goCheckout = () => {
    if (!cartCount) return;
    if (ready && !user) {
      toast('请先登录后再下单', 'info');
      nav('/login');
      return;
    }
    if (user && user.role !== 'customer') {
      toast('当前账号不是食客账号，无法下单', 'error');
      return;
    }
    nav('/checkout/' + id);
  };

  if (loading) {
    return (
      <div className="fl-page">
        <p className="fl-muted">正在加载菜单…</p>
      </div>
    );
  }

  if (error || !data || !data.shop) {
    return (
      <div className="fl-page">
        <Link className="fl-back" to="/">
          ← 返回店铺列表
        </Link>
        <div className="fl-card">
          <h2>店铺暂时无法访问</h2>
          <p className="fl-muted">{error || '店铺不存在'}</p>
        </div>
      </div>
    );
  }

  const { shop, categories, promotions } = data;
  const current = (categories || []).find((c) => c.id === activeCat) || { dishes: [] };
  const dishes = current.dishes || [];

  return (
    <div className="fl-page fl-page-wide fl-has-cart">
      <Link className="fl-back" to="/">
        ← 返回店铺列表
      </Link>

      <section className="fl-shop-hero">
        {shop.coverUrl ? <img className="fl-shop-hero-img" src={shop.coverUrl} alt={shop.name} /> : null}
        <div className="fl-shop-hero-body">
          <div className="fl-list-head">
            <h1>{shop.name}</h1>
            <span className="fl-tag fl-tag-approved">已认证</span>
          </div>
          <p className="fl-meta">
            {shop.category} · 营业时间 {shop.businessHours || '—'} · ★{' '}
            {shop.ratingCount ? shop.ratingAvg.toFixed(1) : '暂无评分'}
          </p>
          <p className="fl-meta">地址：{shop.address} · 电话：{shop.phone}</p>
          {shop.description ? <p className="fl-meta">{shop.description}</p> : null}
        </div>
      </section>

      {promotions && promotions.length ? (
        <div className="fl-promo-row">
          {promotions.map((promo) => (
            <span key={promo.id} className="fl-promo-badge">
              {promo.title} · {promo.summary}
            </span>
          ))}
        </div>
      ) : null}

      {reputation && reputation.reviewCount > 0 ? (
        <section className="fl-card fl-rep-card">
          <div className="fl-list-head">
            <h3 className="fl-sub-title" style={{ margin: 0 }}>
              AI 口碑分析
            </h3>
            <span className="fl-tag fl-tag-approved">好评率 {reputation.positiveRate}%</span>
          </div>
          <p className="fl-meta">{reputation.summary}</p>
          <p className="fl-meta">
            商家均分 {reputation.avgDishRating}
            {reputation.avgRiderRating ? ` · 骑手均分 ${reputation.avgRiderRating}` : ''} · 共{' '}
            {reputation.reviewCount} 条评价
          </p>
          <div className="fl-aspect-list">
            {(reputation.aspects || []).map((item) => (
              <span
                key={item.name}
                className={
                  'fl-aspect ' +
                  (item.score > 0.15 ? 'is-good' : item.score < -0.15 ? 'is-bad' : '')
                }
              >
                {item.name} · {item.labelText}（好评{item.positive} / 差评{item.negative}）
              </span>
            ))}
          </div>
          {reputation.keywords && reputation.keywords.positive.length ? (
            <p className="fl-meta">好评关键词：{reputation.keywords.positive.join('、')}</p>
          ) : null}
          {reputation.keywords && reputation.keywords.negative.length ? (
            <p className="fl-meta">差评关键词：{reputation.keywords.negative.join('、')}</p>
          ) : null}
          {reputation.improvement ? (
            <p className="fl-meta fl-danger">AI 改进建议：{reputation.improvement}</p>
          ) : null}
        </section>
      ) : null}

      {recommend && recommend.dishes && recommend.dishes.length ? (
        <section className="fl-card fl-rec-card">
          <div className="fl-list-head">
            <h3 className="fl-sub-title" style={{ margin: 0 }}>
              AI 为你推荐
            </h3>
            <span className="fl-tag fl-tag-pending">{recommend.personalized ? '个性化推荐' : '新客推荐'}</span>
          </div>
          <p className="fl-meta">{recommend.summary}</p>
          <div className="fl-rec-list">
            {recommend.dishes.map((dish) => {
              const qty = cart[dish.id] || 0;
              return (
                <div key={dish.id} className="fl-rec-item">
                  <div className="fl-rec-img">
                    {dish.imageUrl ? <img src={dish.imageUrl} alt={dish.name} /> : <span>推荐</span>}
                  </div>
                  <div className="fl-rec-body">
                    <b>{dish.name}</b>
                    <span className="fl-rec-reason">{dish.reason}</span>
                    <div className="fl-rec-foot">
                      <span className="fl-price">{fmtMoney(dish.priceCents)}</span>
                      {dish.available ? (
                        <div className="fl-stepper">
                          {qty > 0 ? (
                            <>
                              <button type="button" className="fl-step-btn" onClick={() => changeQty(dish, -1)}>
                                −
                              </button>
                              <span className="fl-step-num">{qty}</span>
                            </>
                          ) : null}
                          <button type="button" className="fl-step-btn fl-step-add" onClick={() => changeQty(dish, 1)}>
                            +
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {!categories || !categories.length ? (
        <div className="fl-card">
          <h2>菜单准备中</h2>
          <p className="fl-muted">这家饭店还没有上架菜品，晚点再来看看。</p>
        </div>
      ) : (
        <>
          <div className="fl-tabs">
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                className={'fl-chip' + (activeCat === cat.id ? ' is-active' : '')}
                onClick={() => setActiveCat(cat.id)}
              >
                {cat.name}
                {cat.dishes && cat.dishes.length ? `（${cat.dishes.length}）` : ''}
              </button>
            ))}
          </div>

          {!dishes.length ? (
            <p className="fl-muted">该分类下暂无菜品。</p>
          ) : (
            <div className="fl-dish-grid">
              {dishes.map((dish) => {
                const qty = cart[dish.id] || 0;
                return (
                  <div key={dish.id} className="fl-dish-card">
                    <div className="fl-dish-img">
                      {dish.imageUrl ? <img src={dish.imageUrl} alt={dish.name} /> : <span>暂无图片</span>}
                    </div>
                    <div className="fl-dish-body">
                      <div className="fl-list-head">
                        <b>{dish.name}</b>
                        {!dish.available ? <span className="fl-tag fl-tag-muted">售罄</span> : null}
                      </div>
                      {dish.description ? <p className="fl-meta fl-clamp2">{dish.description}</p> : null}
                      <p className="fl-price">
                        {fmtMoney(dish.priceCents)}
                        {dish.originPriceCents > dish.priceCents ? <s>{fmtMoney(dish.originPriceCents)}</s> : null}
                      </p>
                      <div className="fl-dish-foot">
                        <span className="fl-meta">已售 {dish.sales}</span>
                        {dish.available ? (
                          <div className="fl-stepper">
                            {qty > 0 ? (
                              <>
                                <button type="button" className="fl-step-btn" onClick={() => changeQty(dish, -1)}>
                                  −
                                </button>
                                <span className="fl-step-num">{qty}</span>
                              </>
                            ) : null}
                            <button type="button" className="fl-step-btn fl-step-add" onClick={() => changeQty(dish, 1)}>
                              +
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {reviews.length ? (
        <section className="fl-card" style={{ marginTop: 14 }}>
          <h3 className="fl-sub-title">最新评价（{reputation ? reputation.reviewCount : reviews.length}）</h3>
          {reviews.map((review) => (
            <div key={review.id} className="fl-review-row">
              <div className="fl-list-head">
                <b>{review.userName}</b>
                <span
                  className={
                    'fl-tag ' +
                    (review.sentiment === 'positive'
                      ? 'fl-tag-approved'
                      : review.sentiment === 'negative'
                        ? 'fl-tag-rejected'
                        : 'fl-tag-muted')
                  }
                >
                  {review.sentimentText}
                </span>
              </div>
              <p className="fl-meta">
                商家 {review.restaurantRating} 星
                {review.riderRating ? ` · 骑手 ${review.riderRating} 星` : ''} · {review.createdAt}
              </p>
              {review.content ? <p className="fl-meta">「{review.content}」</p> : null}
              {review.aspects && review.aspects.length ? (
                <p className="fl-meta">方面：{review.aspects.map((item) => item.name).join('、')}</p>
              ) : null}
            </div>
          ))}
        </section>
      ) : null}

      {cartCount > 0 ? (
        <div className="fl-cart-bar">
          <div className="fl-cart-info">
            <b>{fmtMoney(cartTotal)}</b>
            <span>已选 {cartCount} 件</span>
          </div>
          <button type="button" className="fl-btn fl-btn-primary" onClick={goCheckout}>
            去结算
          </button>
        </div>
      ) : null}
    </div>
  );
}
