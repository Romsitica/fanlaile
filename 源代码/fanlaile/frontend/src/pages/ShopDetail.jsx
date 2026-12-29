import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { Icon } from '../icons';
import { UserTop, useToast } from '../ui';
import { fmtMoney } from '../utils';
import { Blank, FoodPhoto, Sheet } from '../design/controls';
import { SaveShop } from '../design/saved';

const cartKey = (shopId) => 'fl_cart_' + shopId;

export default function ShopDetail() {
  const { id } = useParams();
  const { state } = useLocation();
  const back = /^\/(?:orders|\?[^#]*)?$/.test(state?.fromList) ? state.fromList : '/';
  const [section, setSection] = useState('menu');
  const [bagOpen, setBagOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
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
  const [reviewError, setReviewError] = useState('');
  const [reviewReload, setReviewReload] = useState(0);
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
    setReviewError('');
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
      .catch((err) => { if (alive) setReviewError(err.message); })
      .finally(() => {
        if (alive) setReviewLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [id, reviewFilter, reviewSort, reviewLimit, reviewReload]);

  useEffect(() => {
    let live = true;
    api.get('/shops/' + id + '/recommend')
      .then((res) => { if (live) setRecommend(res); })
      .catch(() => { if (live) setRecommend(null); });
    return () => { live = false; };
  }, [id, user && user.id]);

  const updateCart = useCallback((next) => {
    setCart(next);
    try {
      sessionStorage.setItem(cartKey(id), JSON.stringify(next));
    } catch (e) {
      /* 忽略 */
    }
  }, [id]);

  const allDishes = useMemo(() => {
    const map = {};
    (data?.categories || []).forEach((cat) => {
      (cat.dishes || []).forEach((dish) => {
        map[dish.id] = dish;
      });
    });
    return map;
  }, [data]);

  useEffect(() => {
    if (!data || loading) return;
    const available = {};
    Object.entries(cart).forEach(([dishId, count]) => {
      const dish = allDishes[dishId];
      if (dish?.available && Number.isInteger(count) && count > 0) {
        available[dishId] = Math.min(count, dish.stock, 99);
      }
    });
    if (JSON.stringify(available) !== JSON.stringify(cart)) {
      updateCart(available);
      toast('已根据最新库存调整购物袋');
    }
  }, [data, loading, allDishes, cart, updateCart, toast]);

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
      if (!Object.keys(next).length) setBagOpen(false);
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

  const cartEntries = Object.entries(cart).filter(([dishId]) => allDishes[dishId]);
  const cartCount = cartEntries.reduce((sum, [, qty]) => sum + qty, 0);
  const cartTotal = cartEntries.reduce((sum, [dishId, qty]) => {
    const dish = allDishes[Number(dishId)];
    return sum + (dish ? dish.priceCents * qty : 0);
  }, 0);

  const goCheckout = () => {
    if (!cartCount || !ready) return;
    if (ready && !user) {
      toast('请先登录后再下单', 'info');
      nav('/login', { state: { returnTo: '/checkout/' + id } });
      return;
    }
    if (user && user.role !== 'customer') {
      toast('当前账号不是食客账号，无法下单', 'error');
      return;
    }
    nav('/checkout/' + id, { state: { fromList: back } });
  };

  const stepper = (dish) => {
    const qty = cart[dish.id] || 0;
    return (
      <div className="fl-stepper">
        {qty > 0 ? (
          <>
            <button type="button" className="fl-step-btn" onClick={() => changeQty(dish, -1)} aria-label={'减少一份' + dish.name}>
              <Icon name="minus" size={15} />
            </button>
            <span className="fl-step-num">{qty}</span>
          </>
        ) : null}
        <button
          type="button"
          className="fl-step-btn fl-step-add"
          onClick={() => changeQty(dish, 1)}
          aria-label={'加入购物车：' + dish.name}
          disabled={qty >= Math.min(99, dish.stock)}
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
          <Link className="fl-back" to={back}>
            <Icon name="arrowLeft" size={15} /> {back === '/orders' ? '返回我的订单' : '返回店铺列表'}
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
        <Link className="fl-back" to={back}>
          <Icon name="arrowLeft" size={15} /> {back === '/orders' ? '返回我的订单' : '返回店铺列表'}
        </Link>

        <section className="shop-profile">
          <FoodPhoto icon="store" src={shop.coverUrl || shop.logoUrl} eager />
          <div className="profile-info">
            <div className="profile-name">
              <h1>{shop.name}</h1>
              <span><Icon name="shield" size={15} />已认证</span>
            </div>
            <div className="profile-meta">
              <strong><Icon name="star" size={16} fill="currentColor" />
                {shop.ratingCount ? Number(shop.ratingAvg).toFixed(1) : '暂无评分'}</strong>
              {!!shop.ratingCount && <span>{shop.ratingCount} 条评价</span>}
              <span>{shop.category}</span>
              {shop.businessHours && <span><Icon name="clock" size={14} />{shop.businessHours}</span>}
            </div>
            <div className="profile-location">
              <span><Icon name="mapPin" size={15} />{shop.address || '地址未填写'}</span>
              {shop.phone && <a href={'tel:' + shop.phone}><Icon name="phone" size={15} />{shop.phone}</a>}
            </div>
            {shop.description && <p>{shop.description}</p>}
            {promotions?.length > 0 && (
              <div className="shop-promos">
                {promotions.map((promo) => (
                  <span key={promo.id} title={promo.title}><Icon name="ticket" size={14} />{promo.summary || promo.title}</span>
                ))}
              </div>
            )}
          </div>
          {(!user || customer) && (
            <SaveShop label shop={shop} selected={!!interest?.favorite}
              pending={!ready || !!(customer && (interest?.id !== id || interest.customer !== customer || interest.saving))}
              onToggle={customer ? toggleFavorite : () => nav('/login', { state: { returnTo: '/shops/' + id } })} />
          )}
        </section>
        <nav className="shop-sections" aria-label="店铺内容">
          <button type="button" aria-pressed={section === 'menu'} onClick={() => setSection('menu')}>
            <Icon name="utensils" size={17} />点餐
          </button>
          <button type="button" aria-pressed={section === 'reviews'} onClick={() => setSection('reviews')}>
            <Icon name="message" size={17} />评价{reviewMeta.total > 0 && <small>{reviewMeta.total}</small>}
          </button>
        </nav>

        {section === 'menu' ? (
        <>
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
                  <FoodPhoto className="fl-rec-img" src={dish.imageUrl} />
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
                  aria-pressed={activeCat === cat.id}
                  onClick={(event) => {
                    setActiveCat(cat.id);
                    const list = event.currentTarget.closest('.fl-menu-layout');
                    if (list.getBoundingClientRect().top < 90) list.scrollIntoView({ block: 'start' });
                  }}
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
                      <FoodPhoto className="fl-dish-img" src={dish.imageUrl} />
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

        </>
        ) : reviewError ? (
          <Blank icon="alert" title="评价加载失败" text={reviewError}>
            <button type="button" className="fl-btn fl-btn-ghost" onClick={() => setReviewReload((v) => v + 1)}>重试</button>
          </Blank>
        ) : reviewLoading && !reputation ? (
          <p className="fl-loading" role="status">正在加载评价…</p>
        ) : (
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

        )}
        {cartCount > 0 && (
          <div className="bag-bar">
            <button type="button" aria-haspopup="dialog" className="bag-view"
              onClick={() => { setConfirmClear(false); setBagOpen(true); }}>
              <span className="bag-icon"><Icon name="bag" size={25} /><i>{cartCount}</i></span>
              <div><b>{fmtMoney(cartTotal)}</b><span>查看明细 · 未含优惠和配送费</span></div>
              <Icon name="chevronDown" size={16} />
            </button>
            <button type="button" className="fl-btn fl-btn-primary fl-cart-go" onClick={goCheckout} disabled={!ready}>
              去结算 <Icon name="arrow" size={17} />
            </button>
          </div>
        )}
        {bagOpen && cartCount > 0 && (
          <Sheet className="bag-detail" title={'购物袋 · ' + cartCount + ' 件'} onClose={() => setBagOpen(false)}
            action={<button type="button" className="fl-link-btn" onClick={() => {
              if (confirmClear) { updateCart({}); setBagOpen(false); }
              else setConfirmClear(true);
            }}>
              <Icon name="bin" size={15} />{confirmClear ? '确认清空？' : '清空'}
            </button>}>
            <ul>{cartEntries.map(([key, qty]) => {
              const dish = allDishes[key];
              return (
                <li key={key}>
                  <FoodPhoto src={dish.imageUrl} />
                  <div><b>{dish.name}</b><span>{fmtMoney(dish.priceCents * qty)}</span></div>
                  {stepper(dish)}
                </li>
              );
            })}</ul>
            <footer>
              <b>小计 {fmtMoney(cartTotal)}</b>
              <button className="fl-btn fl-btn-primary" type="button" onClick={goCheckout}>去结算</button>
            </footer>
          </Sheet>
        )}
      </div>
      {previewImage && (
        <Sheet title="评价大图" className="photo-preview" onClose={() => setPreviewImage('')}>
          <img src={previewImage} alt="评价大图" />
        </Sheet>
      )}
    </>
  );
}
