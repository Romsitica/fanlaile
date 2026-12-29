import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { Icon } from '../icons';
import { UserTop, useToast } from '../ui';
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
  const [reviewFilter, setReviewFilter] = useState('all');
  const [reviewSort, setReviewSort] = useState('latest');
  const [reviewLimit, setReviewLimit] = useState(8);
  const [reviewMeta, setReviewMeta] = useState({ total: 0, filteredTotal: 0, hasMore: false });
  const [reviewLoading, setReviewLoading] = useState(false);
  const [recommend, setRecommend] = useState(null);
  const [interest, setInterest] = useState(null);
  const customer = user?.role === 'customer' ? user.id : null;
  useEffect(() => {
    let live = true;
    setInterest(null);
    if (customer) api.post('/shops/' + id + '/interest').then(res => {
      if (live) setInterest({ id, customer, favorite: res.favorite });
    }).catch(() => { if (live) toast('收藏状态加载失败', 'error'); });
    return () => { live = false; };
  }, [id, customer, toast]);
  async function toggleFavorite() {
    setInterest({ ...interest, saving: true });
    try {
      const res = await api.post('/shops/' + id + '/interest', { favorite: !interest.favorite });
      setInterest(prev => prev?.id === id && prev.customer === customer ? { id, customer, favorite: res.favorite } : prev);
    } catch (e) {
      setInterest(prev => prev === null ? null : { ...prev, saving: false });
      toast(e.message, 'error');
    }
  }
  const [previewImage, setPreviewImage] = useState('');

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
    let alive = true;
    setReviewLoading(true);
    const params = new URLSearchParams({
      filter: reviewFilter,
      sort: reviewSort,
      limit: String(reviewLimit),
      offset: '0',
    });
    api
      .get('/shops/' + id + '/reviews?' + params.toString())
      .then((res) => {
        if (!alive) return;
        setReputation(res.reputation || null);
        setReviews(res.reviews || []);
        setReviewMeta({
          total: res.total || 0,
          filteredTotal: res.filteredTotal || 0,
          hasMore: Boolean(res.hasMore),
        });
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setReviewLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [id, reviewFilter, reviewSort, reviewLimit]);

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

  const stepper = (dish) => {
    const qty = cart[dish.id] || 0;
    return (
      <div className="fl-stepper">
        {qty > 0 ? (
          <>
            <button type="button" className="fl-step-btn" onClick={() => changeQty(dish, -1)} aria-label="减少">
              <Icon name="minus" size={15} />
            </button>
            <span className="fl-step-num">{qty}</span>
          </>
        ) : null}
        <button
          type="button"
          className="fl-step-btn fl-step-add"
          onClick={() => changeQty(dish, 1)}
          aria-label="加入购物车"
        >
          <Icon name="plus" size={15} />
        </button>
      </div>
    );
  };

  if (loading) {
    return (
      <>
        <UserTop active="home" />
        <div className="fl-page fl-page-wide">
          <div className="fl-card fl-loading-card">
            <Icon name="clock" size={20} />
            <span>正在加载菜单…</span>
          </div>
        </div>
      </>
    );
  }

  if (error || !data || !data.shop) {
    return (
      <>
        <UserTop active="home" />
        <div className="fl-page fl-page-wide">
          <Link className="fl-back" to="/">
            <Icon name="arrowLeft" size={15} /> 返回店铺列表
          </Link>
          <div className="fl-card fl-empty-v2">
            <h2>店铺暂时无法访问</h2>
            <p className="fl-muted">{error || '店铺不存在'}</p>
            <Link className="fl-btn fl-btn-primary" style={{ marginTop: 12 }} to="/">
              返回首页
            </Link>
          </div>
        </div>
      </>
    );
  }

  const { shop, categories, promotions } = data;
  const current = (categories || []).find((c) => c.id === activeCat) || { dishes: [] };
  const dishes = current.dishes || [];

  return (
    <>
      <UserTop active="home" />
      <div className="fl-page fl-page-wide fl-shop-page fl-has-cart">
        <Link className="fl-back" to="/">
          <Icon name="arrowLeft" size={15} /> 返回店铺列表
        </Link>

        <section className="fl-shop-banner">
          <div className="fl-shop-banner-media">
            {shop.coverUrl ? (
              <img src={shop.coverUrl} alt={shop.name} />
            ) : (
              <span className="fl-shop-cover-fallback">
                <Icon name="store" size={34} />
              </span>
            )}
          </div>
          <div className="fl-shop-banner-body">
            <div className="fl-list-head">
              <h1>{shop.name}</h1>
              {customer && interest?.id === id && interest.customer === customer && (
                <button type="button" className="fl-link-btn" disabled={interest.saving} aria-pressed={interest.favorite} onClick={toggleFavorite}>
                  {interest.favorite ? '★ 已收藏' : '☆ 收藏店铺'}
                </button>
              )}
              <span className="fl-tag fl-tag-approved">已认证</span>
            </div>
            <div className="fl-shop-meta">
              <span className="fl-rating">
                <Icon name="star" size={15} fill="currentColor" />
                {shop.ratingCount ? shop.ratingAvg.toFixed(1) : '暂无评分'}
                {shop.ratingCount ? `（${shop.ratingCount}）` : ''}
              </span>
              <span className="fl-shop-dot">·</span>
              <span>{shop.category}</span>
              <span className="fl-shop-dot">·</span>
              <span>营业 {shop.businessHours || '—'}</span>
            </div>
            <p className="fl-shop-addr">
              <Icon name="mapPin" size={14} />
              {shop.address}
            </p>
            <p className="fl-shop-addr">
              <Icon name="phone" size={14} />
              {shop.phone}
            </p>
            {shop.description ? <p className="fl-shop-desc">{shop.description}</p> : null}
            {promotions && promotions.length ? (
              <div className="fl-deals fl-deals-lg">
                {promotions.map((promo) => (
                  <span key={promo.id}>
                    {promo.title} · {promo.summary}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </section>

        {recommend && recommend.dishes && recommend.dishes.length ? (
          <section className="fl-card fl-rec-card">
            <div className="fl-list-head">
              <h3 className="fl-sub-title fl-sub-title-inline">
                <Icon name="sparkles" size={18} /> AI 为你推荐
              </h3>
              <span className="fl-tag fl-tag-orange">{recommend.personalized ? '个性化推荐' : '新客推荐'}</span>
            </div>
            <p className="fl-meta">{recommend.summary}</p>
            <div className="fl-rec-list">
              {recommend.dishes.map((dish) => (
                <div key={dish.id} className="fl-rec-item">
                  <div className="fl-rec-img">
                    {dish.imageUrl ? <img src={dish.imageUrl} alt={dish.name} /> : <Icon name="utensils" size={26} />}
                  </div>
                  <div className="fl-rec-body">
                    <b>{dish.name}</b>
                    <span className="fl-rec-reason">{dish.reason}</span>
                    <div className="fl-rec-foot">
                      <span className="fl-price">{fmtMoney(dish.priceCents)}</span>
                      {dish.available ? stepper(dish) : null}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {!categories || !categories.length ? (
          <div className="fl-card fl-empty-v2">
            <h2>菜单准备中</h2>
            <p className="fl-muted">这家饭店还没有上架菜品，晚点再来看看。</p>
          </div>
        ) : (
          <div className="fl-menu-layout">
            <aside className="fl-cat-side">
              {categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  className={'fl-cat-side-btn' + (activeCat === cat.id ? ' is-active' : '')}
                  onClick={() => setActiveCat(cat.id)}
                >
                  <span>{cat.name}</span>
                  {cat.dishes && cat.dishes.length ? <em>{cat.dishes.length}</em> : null}
                </button>
              ))}
            </aside>
            <div className="fl-menu-main">
              <div className="fl-menu-head">
                <h2>{current.name || '菜单'}</h2>
                <span className="fl-meta">{dishes.length} 道菜品</span>
              </div>
              {!dishes.length ? (
                <p className="fl-muted">该分类下暂无菜品。</p>
              ) : (
                <div className="fl-dish-list">
                  {dishes.map((dish) => (
                    <div key={dish.id} className="fl-dish-row">
                      <div className="fl-dish-img">
                        {dish.imageUrl ? (
                          <img src={dish.imageUrl} alt={dish.name} />
                        ) : (
                          <span>
                            <Icon name="utensils" size={24} />
                          </span>
                        )}
                      </div>
                      <div className="fl-dish-body">
                        <div className="fl-list-head">
                          <b>{dish.name}</b>
                          {!dish.available ? <span className="fl-tag fl-tag-muted">售罄</span> : null}
                        </div>
                        {dish.description ? <p className="fl-meta fl-clamp2">{dish.description}</p> : null}
                        <p className="fl-meta">
                          已售 {dish.sales} · 库存 {dish.stock}
                        </p>
                        <div className="fl-dish-foot">
                          <span className="fl-price">
                            {fmtMoney(dish.priceCents)}
                            {dish.originPriceCents > dish.priceCents ? (
                              <s>{fmtMoney(dish.originPriceCents)}</s>
                            ) : null}
                          </span>
                          {dish.available ? stepper(dish) : null}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        <section className="fl-card fl-reviews-card">
          <div className="fl-rev-head">
            <h3 className="fl-sub-title fl-sub-title-inline">
              <Icon name="message" size={18} /> 用户评价
            </h3>
            {reputation && reputation.reviewCount ? (
              <span className="fl-meta">共 {reputation.reviewCount} 条</span>
            ) : null}
          </div>

          {!reputation || !reputation.reviewCount ? (
            <div className="fl-empty-v2" style={{ padding: '26px 10px' }}>
              <span className="fl-empty-ico">
                <Icon name="message" size={26} />
              </span>
              <h2>暂无评价</h2>
              <p className="fl-muted">下单体验后，欢迎来分享你的真实感受。</p>
            </div>
          ) : (
            <>
              <div className="fl-rev-summary">
                <div className="fl-rev-score">
                  <b>{Number(reputation.avgDishRating || 0).toFixed(1)}</b>
                  <div className="fl-rev-stars" aria-label={`平均 ${reputation.avgDishRating} 星`}>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <Icon
                        key={n}
                        name="star"
                        size={15}
                        fill={n <= Math.round(reputation.avgDishRating || 0) ? 'currentColor' : 'none'}
                      />
                    ))}
                  </div>
                  <span className="fl-meta">商家均分 · 好评率 {reputation.positiveRate}%</span>
                </div>
                <div className="fl-rev-dist">
                  {(reputation.distribution || []).map((row) => (
                    <div key={row.stars} className="fl-rev-dist-row">
                      <span>{row.stars} 星</span>
                      <div className="fl-rev-dist-bar">
                        <i style={{ width: `${row.percent}%` }} />
                      </div>
                      <em>{row.percent}%</em>
                    </div>
                  ))}
                </div>
              </div>

              <div className="fl-rev-ai">
                <div className="fl-list-head">
                  <span className="fl-rev-ai-title">
                    <Icon name="sparkles" size={16} /> AI 口碑摘要
                  </span>
                  <span className="fl-tag fl-tag-approved">
                    好评 {reputation.positiveCount || 0} · 中评 {reputation.neutralCount || 0} · 差评{' '}
                    {reputation.negativeCount || 0}
                  </span>
                </div>
                <p className="fl-meta">{reputation.summary}</p>
                {(reputation.aspects || []).length ? (
                  <div className="fl-aspect-list">
                    {(reputation.aspects || []).map((item) => (
                      <span
                        key={item.name}
                        className={
                          'fl-aspect ' + (item.score > 0.15 ? 'is-good' : item.score < -0.15 ? 'is-bad' : '')
                        }
                      >
                        {item.name} · {item.labelText}（好评{item.positive} / 差评{item.negative}）
                      </span>
                    ))}
                  </div>
                ) : null}
                {reputation.keywords && reputation.keywords.positive && reputation.keywords.positive.length ? (
                  <div className="fl-rev-tags">
                    {reputation.keywords.positive.slice(0, 8).map((word) => (
                      <span key={word} className="fl-rev-tag is-good">
                        “{word}”
                      </span>
                    ))}
                    {(reputation.keywords.negative || []).slice(0, 4).map((word) => (
                      <span key={word} className="fl-rev-tag is-bad">
                        “{word}”
                      </span>
                    ))}
                  </div>
                ) : null}
                {reputation.improvement ? (
                  <p className="fl-meta fl-danger">AI 改进建议：{reputation.improvement}</p>
                ) : null}
              </div>

              <div className="fl-rev-toolbar">
                <div className="fl-tabs" style={{ margin: 0 }}>
                  {[
                    ['all', `全部 ${reputation.reviewCount || 0}`],
                    ['positive', `好评 ${reputation.positiveCount || 0}`],
                    ['neutral', `中评 ${reputation.neutralCount || 0}`],
                    ['negative', `差评 ${reputation.negativeCount || 0}`],
                  ].map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className={'fl-chip' + (reviewFilter === key ? ' is-active' : '')}
                      onClick={() => {
                        setReviewFilter(key);
                        setReviewLimit(8);
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <select
                  className="fl-input fl-rev-sort"
                  aria-label="评价排序"
                  value={reviewSort}
                  onChange={(e) => {
                    setReviewSort(e.target.value);
                    setReviewLimit(8);
                  }}
                >
                  <option value="latest">最新评价</option>
                  <option value="rating_desc">评分从高到低</option>
                  <option value="rating_asc">评分从低到高</option>
                </select>
              </div>

              {reviewLoading && !reviews.length ? (
                <div className="fl-loading-card">
                  <Icon name="clock" size={20} />
                  <span>正在加载评价…</span>
                </div>
              ) : !reviews.length ? (
                <div className="fl-empty-v2" style={{ padding: '30px 10px' }}>
                  <span className="fl-empty-ico">
                    <Icon name="message" size={24} />
                  </span>
                  <h2>
                    暂无
                    {reviewFilter === 'positive' ? '好评' : reviewFilter === 'neutral' ? '中评' : reviewFilter === 'negative' ? '差评' : '评价'}
                  </h2>
                  <p className="fl-muted">换个筛选条件看看吧。</p>
                </div>
              ) : (
                <div className="fl-rev-list">
                  {reviews.map((review) => (
                    <div key={review.id} className="fl-rev-item">
                      <div className="fl-rev-top">
                        <span className="fl-avatar fl-rev-avatar">
                          {review.anonymous ? '匿' : (review.userName || '客').slice(0, 1)}
                        </span>
                        <div className="fl-rev-user">
                          <div className="fl-rev-name-row">
                            <b>{review.userName}</b>
                            {review.anonymous ? <span className="fl-tag fl-tag-muted">匿名</span> : null}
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
                          <div className="fl-rev-meta-row">
                            <span className="fl-rev-stars">
                              {[1, 2, 3, 4, 5].map((n) => (
                                <Icon
                                  key={n}
                                  name="star"
                                  size={13}
                                  fill={n <= review.restaurantRating ? 'currentColor' : 'none'}
                                />
                              ))}
                            </span>
                            {review.riderRating ? <span className="fl-meta">骑手 {review.riderRating} 星</span> : null}
                            <span className="fl-meta">{String(review.createdAt || '').slice(0, 10)}</span>
                          </div>
                        </div>
                      </div>
                      {review.content ? (
                        <p className="fl-rev-content">{review.content}</p>
                      ) : (
                        <p className="fl-meta">该用户没有填写文字评价，只打了星级。</p>
                      )}
                      {review.images && review.images.length ? (
                        <div className="fl-rev-imgs">
                          {review.images.map((url, idx) => (
                            <button
                              key={url + idx}
                              type="button"
                              className="fl-rev-img"
                              aria-label="查看大图"
                              onClick={() => setPreviewImage(url)}
                            >
                              <img src={url} alt={`评价图片${idx + 1}`} loading="lazy" />
                            </button>
                          ))}
                        </div>
                      ) : null}
                      {review.dishes && review.dishes.length ? (
                        <p className="fl-rev-dishes">
                          <Icon name="utensils" size={13} /> 消费：{review.dishes.slice(0, 4).join('、')}
                          {review.dishes.length > 4 ? ' 等' : ''}
                        </p>
                      ) : null}
                      {review.aspects && review.aspects.length ? (
                        <div className="fl-rev-tags">
                          {review.aspects.map((item) => (
                            <span
                              key={item.name}
                              className={
                                'fl-rev-tag ' +
                                (item.label === 'positive' ? 'is-good' : item.label === 'negative' ? 'is-bad' : '')
                              }
                            >
                              {item.name}·{item.label === 'positive' ? '好评' : item.label === 'negative' ? '差评' : '中评'}
                            </span>
                          ))}
                        </div>
                      ) : null}
                      {review.merchantReply ? (
                        <div className="fl-rev-reply">
                          <b>商家回复</b>
                          <p>{review.merchantReply}</p>
                          {review.repliedAt ? <em>{review.repliedAt.slice(0, 16)}</em> : null}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}

              {reviewMeta.hasMore ? (
                <button
                  type="button"
                  className="fl-btn fl-btn-ghost fl-btn-block fl-rev-more"
                  onClick={() => setReviewLimit((n) => n + 8)}
                  disabled={reviewLoading}
                >
                  {reviewLoading
                    ? '加载中…'
                    : `加载更多评价（剩余 ${Math.max(0, reviewMeta.filteredTotal - reviews.length)} 条）`}
                </button>
              ) : null}
            </>
          )}
        </section>

        {cartCount > 0 ? (
          <div className="fl-cart-bar">
            <span className="fl-cart-bag">
              <Icon name="bag" size={24} />
              <i>{cartCount}</i>
            </span>
            <div className="fl-cart-info">
              <b>{fmtMoney(cartTotal)}</b>
              <span>已选 {cartCount} 件 · 结算页计算优惠与配送费</span>
            </div>
            <button type="button" className="fl-btn fl-btn-primary fl-cart-go" onClick={goCheckout}>
              去结算
            </button>
          </div>
        ) : null}
      </div>
      {previewImage ? (
        <div className="fl-img-viewer" role="dialog" aria-modal="true" onClick={() => setPreviewImage('')}>
          <button
            type="button"
            className="fl-img-viewer-close"
            aria-label="关闭"
            onClick={() => setPreviewImage('')}
          >
            <Icon name="x" size={22} />
          </button>
          <img src={previewImage} alt="评价大图" onClick={(e) => e.stopPropagation()} />
        </div>
      ) : null}
    </>
  );
}
